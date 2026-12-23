import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { Server as SocketServer } from "socket.io";
import { randomBytes } from "node:crypto";
import { SessionStore, type SessionRecord } from "./session-store.js";

export interface ServerConfig {
  corsOrigin: string;
  serviceName: string;
  version: string;
  sessionTtlMs?: number;
  disconnectGraceMs?: number;
  pairingRateLimit?: number;
  pairingWindowMs?: number;
}

export interface SignalingServer {
  httpServer: HttpServer;
  socketServer: SocketServer;
  sessions: SessionStore;
}

export function createSignalingServer(config: ServerConfig): SignalingServer {
  const httpServer = createHttpServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/health") {
      response.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: "not_found" }));
      return;
    }

    response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({
      status: "ok",
      service: config.serviceName,
      version: config.version
    }));
  });

  let socketServer: SocketServer;
  const storeOptions = { onExpire: (s: SessionRecord) => {
    if (s.receiverSocketId) socketServer.to(s.receiverSocketId).emit("session:expired", { sessionId: s.id, expiredAt: new Date(s.expiresAt).toISOString() });
    if (s.senderSocketId) socketServer.to(s.senderSocketId).emit("session:expired", { sessionId: s.id, expiredAt: new Date(s.expiresAt).toISOString() });
  }};
  const sessions = config.sessionTtlMs === undefined ? new SessionStore(storeOptions) : new SessionStore({ ...storeOptions, ttlMs: config.sessionTtlMs });
  socketServer = new SocketServer(httpServer, {
    cors: { origin: config.corsOrigin },
    maxHttpBufferSize: 64 * 1024,
    // Polling remains enabled for broad local development compatibility; WebRTC
    // media is never accepted or relayed by this server.
    transports: ["websocket", "polling"]
  });

  const attempts = new Map<string, { count: number; at: number }>();
  const windowMs = config.pairingWindowMs ?? 60_000;
  const limit = config.pairingRateLimit ?? 5;
  const disconnectGraceMs = config.disconnectGraceMs ?? 30_000;
  const error = (socket: any, code: string, message: string) => socket.emit("session:error", { code, message });
  const validCode = (v: unknown): v is string => typeof v === "string" && /^\d{6}$/.test(v);
  const validId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{32}$/.test(v);
  const validToken = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{40,}$/.test(v);
  const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const validCandidateLine = (line: string): boolean => {
    if (line === "") return true; // WebRTC end-of-candidates representation.
    if (Buffer.byteLength(line, "utf8") > 16_384) return false;
    const fields = line.trim().split(/\s+/);
    return fields.length >= 8 && fields[0]?.startsWith("candidate:") === true &&
      /^\d+$/.test(fields[1] ?? "") && /^(udp|tcp)$/i.test(fields[2] ?? "") &&
      /^\d+$/.test(fields[3] ?? "") && /^\d+$/.test(fields[5] ?? "") &&
      fields[6] === "typ" && /^(host|srflx|prflx|relay)$/i.test(fields[7] ?? "");
  };
  const hitLimit = (key: string, now: number): boolean => {
    const prior = attempts.get(key);
    if (prior && now - prior.at < windowMs && prior.count >= limit) return true;
    attempts.set(key, { count: prior && now - prior.at < windowMs ? prior.count + 1 : 1, at: now });
    return false;
  };
  const getAuthorized = (socket: any, sessionId: unknown, token: unknown): { s: SessionRecord; role: "receiver" | "sender" } | undefined => {
    if (!validId(sessionId) || !validToken(token)) return undefined;
    const s = sessions.get(sessionId); if (!s) return undefined;
    if (s.revoked || s.expiresAt <= Date.now()) return undefined;
    if (s.receiverSocketId === socket.id && token === s.receiverToken) return { s, role: "receiver" };
    if (s.senderSocketId === socket.id && token === s.senderToken) return { s, role: "sender" };
    return undefined;
  };
  const relay = (socket: any, event: string, payload: unknown) => {
    if (!object(payload)) return error(socket, "invalid_payload", "Payload must be an object");
    const auth = getAuthorized(socket, payload?.sessionId, payload?.authorizationToken);
    if (!auth || !["APPROVED", "NEGOTIATING", "CONNECTED"].includes(auth.s.state)) return error(socket, "unauthorized", "Not authorized for this session");
    const description = payload.description;
    // The Android sender is the sole offerer; the browser receiver is the sole answerer.
    if (event === "signaling:offer" && auth.role !== "sender") return error(socket, "invalid_state", "Only the sender may offer");
    if (event === "signaling:answer" && auth.role !== "receiver") return error(socket, "invalid_state", "Only the receiver may answer");
    if ((event === "signaling:offer" || event === "signaling:answer") && (!object(description) || description.type !== event.slice("signaling:".length) || typeof description.sdp !== "string" || description.sdp.length === 0 || Buffer.byteLength(description.sdp, "utf8") > 48 * 1024)) return error(socket, "invalid_payload", "Invalid session description");
    const candidate = payload.candidate;
    if (event === "signaling:ice" && (!object(candidate) || typeof candidate.candidate !== "string" || !validCandidateLine(candidate.candidate) || (candidate.sdpMid !== undefined && candidate.sdpMid !== null && (typeof candidate.sdpMid !== "string" || candidate.sdpMid.length === 0 || candidate.sdpMid.length > 256)) || (candidate.sdpMLineIndex !== undefined && candidate.sdpMLineIndex !== null && (!Number.isInteger(candidate.sdpMLineIndex) || (candidate.sdpMLineIndex as number) < 0 || (candidate.sdpMLineIndex as number) > 255)) || (candidate.usernameFragment !== undefined && candidate.usernameFragment !== null && (typeof candidate.usernameFragment !== "string" || candidate.usernameFragment.length === 0 || candidate.usernameFragment.length > 256)))) return error(socket, "invalid_payload", "Invalid ICE candidate");
    const isIceRestart = event === "signaling:offer" && payload.iceRestart === true && ["NEGOTIATING", "CONNECTED"].includes(auth.s.state);
    if (event === "signaling:offer" && !isIceRestart && (auth.s.state !== "APPROVED" || auth.s.offerStarted)) return error(socket, "invalid_state", "Only one initial offer is allowed");
    if (event === "signaling:answer" && (!auth.s.offerStarted || auth.s.answerSent || auth.s.state !== "NEGOTIATING")) return error(socket, "invalid_state", "Answer is not expected");
    // Do not deliver trickled ICE until the answer has crossed the server.
    // A browser can gather answer candidates immediately after
    // setLocalDescription(answer), while the native sender still has no
    // remote description. Queue pre-answer candidates and flush them after
    // the answer is relayed instead of making clients retry or exposing the
    // native peer to an out-of-order addIceCandidate call.
    if (event === "signaling:ice" && (!auth.s.offerStarted || !["NEGOTIATING", "CONNECTED"].includes(auth.s.state))) return error(socket, "invalid_state", "ICE is not expected before the offer");
    // An empty candidate is an end-of-candidates marker, not a transport
    // candidate. It is optional for this MVP and is deliberately not relayed
    // to native peers while diagnosing the Android network-thread abort.
    if (event === "signaling:ice" && object(candidate) && candidate.candidate === "") return;
    if (event === "signaling:offer") {
      if (isIceRestart) { auth.s.answerSent = false; auth.s.pendingIce = []; }
      auth.s.offerStarted = true; auth.s.state = "NEGOTIATING";
    }
    if (event === "signaling:ice" && !auth.s.answerSent) {
      auth.s.pendingIce.push({ role: auth.role, candidate: candidate as Record<string, unknown> });
      return;
    }
    if (event === "signaling:answer") auth.s.answerSent = true;
    const target = auth.role === "receiver" ? auth.s.senderSocketId : auth.s.receiverSocketId;
    if (target) {
      // Authorization tokens are participant-scoped secrets. Validate the
      // sender token above, but never disclose it to the remote participant.
      const relayed = event === "signaling:ice"
        ? { sessionId: auth.s.id, candidate }
        : { sessionId: auth.s.id, description };
      socketServer.to(target).emit(event, relayed);
    }
    if (event === "signaling:answer") {
      for (const queued of auth.s.pendingIce.splice(0)) {
        const queuedTarget = queued.role === "receiver" ? auth.s.senderSocketId : auth.s.receiverSocketId;
        if (queuedTarget) socketServer.to(queuedTarget).emit("signaling:ice", { sessionId: auth.s.id, candidate: queued.candidate });
      }
    }
  };
  socketServer.on("connection", (socket) => {
    socket.on("session:create", (payload: unknown) => {
      // Socket.IO clients commonly send an empty object for a no-options
      // request. Treat it the same as an omitted payload.
      if (payload !== undefined && payload !== null && (!object(payload) || Object.keys(payload).length !== 0)) {
        return error(socket, "invalid_payload", "Create payload must be empty");
      }
      const { session, code } = sessions.create();
      session.receiverSocketId = socket.id;
      socket.emit("session:created", { sessionId: session.id, pairingCode: code, state: session.state, expiresAt: new Date(session.expiresAt).toISOString(), authorizationToken: session.receiverToken });
    });
    socket.on("pairing:join", (payload: unknown) => {
      if (!object(payload) || !validCode(payload.pairingCode)) return error(socket, "invalid_payload", "pairingCode must be six digits");
      const ipKey = `ip:${socket.handshake.address}`; const socketKey = `socket:${socket.id}`; const codeKey = `code:${payload.pairingCode}`; const now = Date.now();
      if ([ipKey, socketKey, codeKey].some((key) => hitLimit(key, now))) return error(socket, "rate_limited", "Too many pairing attempts");
      const s = sessions.findByCode(payload.pairingCode); if (!s || s.expiresAt <= now) return error(socket, s ? "expired" : "not_found", "Session unavailable");
      if (s.senderSocketId || s.state !== "WAITING") return error(socket, "already_paired", "Session already has a sender");
      s.senderSocketId = socket.id; s.state = "PAIRING_REQUESTED"; socket.data.pendingSessionId = s.id;
      socket.emit("pairing:joined", { sessionId: s.id });
      socketServer.to(s.receiverSocketId!).emit("pairing:requested", { sessionId: s.id, senderId: socket.id });
    });
    socket.on("pairing:approve", (payload: unknown) => {
      if (!object(payload) || !validId(payload.sessionId) || !validToken(payload.authorizationToken) || typeof payload.approved !== "boolean") return error(socket, "invalid_payload", "Invalid approval payload");
      const auth = getAuthorized(socket, payload.sessionId, payload.authorizationToken); const s = auth?.s;
      if (!s || auth.role !== "receiver" || s.senderSocketId === undefined) return error(socket, "unauthorized", "Only the session receiver may approve");
      if (payload.senderId !== s.senderSocketId) return error(socket, "unauthorized", "senderId does not match pending sender");
      if (s.state !== "PAIRING_REQUESTED") return error(socket, "invalid_state", "No pairing request is pending");
      if (payload.approved !== true) {
        // A rejected request is not a terminal session failure. Keep the
        // receiver's temporary session alive so it can approve a later
        // sender, while invalidating the pending sender binding.
        socketServer.to(s.senderSocketId).emit("pairing:rejected", { sessionId: s.id, reason: "receiver_rejected" });
        delete s.senderSocketId;
        delete s.senderToken;
        s.state = "WAITING";
        return;
      }
      s.senderToken = randomBytes(32).toString("base64url"); s.state = "APPROVED";
      socketServer.to(s.senderSocketId).emit("pairing:approved", { sessionId: s.id, authorizationToken: s.senderToken });
      if (s.receiverSocketId) socketServer.to(s.receiverSocketId).emit("pairing:approved", { sessionId: s.id });
    });
    for (const event of ["signaling:offer", "signaling:answer", "signaling:ice"]) socket.on(event, (p: any) => relay(socket, event, p));
    socket.on("session:resume", (p: unknown) => {
      if (!object(p) || !validId(p.sessionId) || !validToken(p.authorizationToken)) {
        return error(socket, "invalid_payload", "Invalid resume payload");
      }
      const s = sessions.get(p.sessionId);
      if (!s || s.revoked || s.expiresAt <= Date.now()) {
        return error(socket, s ? "expired" : "not_found", "Session unavailable");
      }
      if (p.authorizationToken === s.receiverToken) {
        clearTimeout(s.receiverDisconnectTimer);
        delete s.receiverDisconnectTimer;
        s.receiverSocketId = socket.id;
        socket.emit("session:resumed", {
          sessionId: s.id,
          role: "receiver",
          state: s.state,
          expiresAt: new Date(s.expiresAt).toISOString(),
          approved: Boolean(s.senderToken),
        });
        if (s.senderToken && s.senderSocketId) {
          s.offerStarted = false;
          s.answerSent = false;
          s.pendingIce = [];
          s.state = "APPROVED";
          socketServer.to(s.senderSocketId).emit("session:peer_resumed", { sessionId: s.id, role: "receiver" });
        }
        return;
      }
      if (s.senderToken && p.authorizationToken === s.senderToken) {
        clearTimeout(s.senderDisconnectTimer);
        delete s.senderDisconnectTimer;
        s.senderSocketId = socket.id;
        socket.emit("session:resumed", {
          sessionId: s.id,
          role: "sender",
          state: s.state,
          expiresAt: new Date(s.expiresAt).toISOString(),
          approved: true,
        });
        return;
      }
      return error(socket, "unauthorized", "Not authorized to resume this session");
    });
    socket.on("session:disconnect", (p: unknown) => { if (!object(p)) return error(socket, "invalid_payload", "Invalid disconnect payload"); const auth = getAuthorized(socket, p.sessionId, p.authorizationToken); if (!auth) return error(socket, "unauthorized", "Not authorized"); const s = sessions.remove(auth.s.id); if (!s) return; const other = auth.role === "receiver" ? s.senderSocketId : s.receiverSocketId; if (other) socketServer.to(other).emit("session:disconnected", { sessionId: s.id, reason: auth.role === "receiver" ? "receiver_closed" : "sender_closed" }); });
    socket.on("disconnect", () => {
      for (const s of [...sessions.sessions.values()]) {
        if (s.receiverSocketId === socket.id) {
          delete s.receiverSocketId;
          clearTimeout(s.receiverDisconnectTimer);
          s.receiverDisconnectTimer = setTimeout(() => {
            const removed = sessions.remove(s.id);
            if (removed?.senderSocketId) {
              socketServer.to(removed.senderSocketId).emit("session:disconnected", { sessionId: s.id, reason: "receiver_closed" });
            }
          }, disconnectGraceMs);
          s.receiverDisconnectTimer.unref?.();
        } else if (s.senderSocketId === socket.id) {
          delete s.senderSocketId;
          clearTimeout(s.senderDisconnectTimer);
          s.senderDisconnectTimer = setTimeout(() => {
            const removed = sessions.remove(s.id);
            if (removed?.receiverSocketId) {
              socketServer.to(removed.receiverSocketId).emit("session:disconnected", { sessionId: s.id, reason: "sender_closed" });
            }
          }, disconnectGraceMs);
          s.senderDisconnectTimer.unref?.();
        }
      }
    });
  });
  return { httpServer, socketServer, sessions };
}
