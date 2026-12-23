const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { createSignalingServer } = require("../dist/server.js");
const { io } = require("socket.io-client");

const activeServers = new Set();

afterEach(async () => {
  for (const client of activeClients) client.close();
  await Promise.all([...activeServers].map((server) => new Promise((resolve, reject) => {
    server.socketServer.close((error) => error ? reject(error) : resolve());
  })));
  activeServers.clear();
});

const activeClients = new Set();
function connect(baseUrl) {
  const client = io(baseUrl, { transports: ["websocket"], autoConnect: false });
  activeClients.add(client); client.connect();
  return new Promise((resolve, reject) => { client.once("connect", () => resolve(client)); client.once("connect_error", reject); });
}
function once(client, event) { return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`timeout: ${event}`)), 1000); client.once(event, (value) => { clearTimeout(timer); resolve(value); }); }); }
async function sessionPair(baseUrl) {
  const receiver = await connect(baseUrl); receiver.emit("session:create"); const created = await once(receiver, "session:created");
  const sender = await connect(baseUrl); sender.emit("pairing:join", { pairingCode: created.pairingCode }); const request = await once(receiver, "pairing:requested");
  return { receiver, sender, created, request };
}

async function startServer() {
  const server = createSignalingServer({
    corsOrigin: "*",
    serviceName: "screenbridge-signaling",
    version: "test"
  });
  activeServers.add(server);

  await new Promise((resolve, reject) => {
    server.httpServer.once("error", reject);
    server.httpServer.listen(0, "127.0.0.1", resolve);
  });

  const address = server.httpServer.address();
  assert.ok(address && typeof address === "object");
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

test("GET /health returns service status", async () => {
  const { baseUrl } = await startServer();
  const response = await fetch(`${baseUrl}/health`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "screenbridge-signaling",
    version: "test"
  });
});

test("unknown HTTP paths return JSON 404", async () => {
  const { baseUrl } = await startServer();
  const response = await fetch(`${baseUrl}/not-a-route`);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});

test("Socket.IO transport handshake is available without app handlers", async () => {
  const { baseUrl } = await startServer();
  const response = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`);
  const handshake = await response.text();
  const packet = handshake.startsWith("0") ? JSON.parse(handshake.slice(1)) : null;

  assert.equal(response.status, 200);
  assert.ok(packet && typeof packet.sid === "string");
  assert.ok(packet.upgrades.includes("websocket"));
});

test("valid create, join, receiver approval and authorized relay", async () => {
  const { baseUrl } = await startServer(); const { receiver, sender, created, request } = await sessionPair(baseUrl);
  receiver.emit("pairing:approve", { sessionId: created.sessionId, senderId: request.senderId, approved: true, authorizationToken: created.authorizationToken });
  const approved = await once(sender, "pairing:approved"); assert.match(approved.authorizationToken, /^[A-Za-z0-9_-]{40,}$/);
  const relay = once(receiver, "signaling:offer"); sender.emit("signaling:offer", { sessionId: created.sessionId, authorizationToken: approved.authorizationToken, description: { type: "offer", sdp: "v=0" } });
  assert.deepEqual(await relay, { sessionId: created.sessionId, description: { type: "offer", sdp: "v=0" } });
});

test("unauthorized approval, pre-approval, and cross-session signaling are rejected", async () => {
  const { baseUrl } = await startServer(); const a = await sessionPair(baseUrl); const b = await sessionPair(baseUrl);
  const staleToken = "x".repeat(43);
  a.sender.emit("pairing:approve", { sessionId: a.created.sessionId, senderId: a.request.senderId, approved: true, authorizationToken: staleToken });
  assert.equal((await once(a.sender, "session:error")).code, "unauthorized");
  a.sender.emit("signaling:offer", { sessionId: a.created.sessionId, authorizationToken: staleToken, description: { type: "offer", sdp: "v=0" } });
  assert.equal((await once(a.sender, "session:error")).code, "unauthorized");
  a.receiver.emit("pairing:approve", { sessionId: a.created.sessionId, senderId: a.request.senderId, approved: true, authorizationToken: a.created.authorizationToken }); const aa = await once(a.sender, "pairing:approved");
  a.sender.emit("signaling:offer", { sessionId: b.created.sessionId, authorizationToken: aa.authorizationToken, description: { type: "offer", sdp: "v=0" } });
  assert.equal((await once(a.sender, "session:error")).code, "unauthorized");
});

test("second sender is rejected and invalid payloads are rejected", async () => {
  const { baseUrl } = await startServer(); const first = await sessionPair(baseUrl); const second = await connect(baseUrl);
  second.emit("pairing:join", { pairingCode: first.created.pairingCode }); assert.equal((await once(second, "session:error")).code, "already_paired");
  first.receiver.emit("pairing:approve", null); assert.equal((await once(first.receiver, "session:error")).code, "invalid_payload");
});

test("receiver rejection keeps the temporary session available for retry", async () => {
  const { baseUrl } = await startServer();
  const first = await sessionPair(baseUrl);
  first.receiver.emit("pairing:approve", {
    sessionId: first.created.sessionId,
    senderId: first.request.senderId,
    approved: false,
    authorizationToken: first.created.authorizationToken,
  });
  assert.deepEqual(await once(first.sender, "pairing:rejected"), {
    sessionId: first.created.sessionId,
    reason: "receiver_rejected",
  });
  const retry = await connect(baseUrl);
  retry.emit("pairing:join", { pairingCode: first.created.pairingCode });
  const request = await once(first.receiver, "pairing:requested");
  assert.equal(request.sessionId, first.created.sessionId);
});

test("invalid joins are rate limited", async () => {
  const { baseUrl } = await startServer(); const client = await connect(baseUrl);
  for (let i = 0; i < 5; i++) { client.emit("pairing:join", { pairingCode: "000000" }); assert.ok(["not_found", "rate_limited"].includes((await once(client, "session:error")).code)); }
  client.emit("pairing:join", { pairingCode: "000000" }); assert.equal((await once(client, "session:error")).code, "rate_limited");
});

test("disconnect cleanup revokes tokens and expiry emits expiration", async () => {
  const { baseUrl, server } = await startServer(); const pair = await sessionPair(baseUrl);
  pair.receiver.emit("pairing:approve", { sessionId: pair.created.sessionId, senderId: pair.request.senderId, approved: true, authorizationToken: pair.created.authorizationToken }); const approved = await once(pair.sender, "pairing:approved");
  pair.sender.emit("session:disconnect", { sessionId: pair.created.sessionId, authorizationToken: approved.authorizationToken }); await once(pair.receiver, "session:disconnected");
  assert.equal(server.sessions.get(pair.created.sessionId), undefined);
  pair.sender.emit("signaling:offer", { sessionId: pair.created.sessionId, authorizationToken: approved.authorizationToken, description: { type: "offer", sdp: "v=0\r\n" } });
  assert.equal((await once(pair.sender, "session:error")).code, "unauthorized");
  const short = createSignalingServer({ corsOrigin: "*", serviceName: "test", version: "test", sessionTtlMs: 20 }); activeServers.add(short);
  await new Promise((resolve, reject) => short.httpServer.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  const receiver = await connect(`http://127.0.0.1:${short.httpServer.address().port}`); receiver.emit("session:create"); const created = await once(receiver, "session:created");
  assert.equal((await once(receiver, "session:expired")).sessionId, created.sessionId);
});

test("M2 signaling accepts sender offer, receiver answer, and trickled ICE both directions", async () => {
  const { baseUrl } = await startServer(); const pair = await sessionPair(baseUrl);
  pair.receiver.emit("pairing:approve", { sessionId: pair.created.sessionId, senderId: pair.request.senderId, approved: true, authorizationToken: pair.created.authorizationToken });
  const approved = await once(pair.sender, "pairing:approved");
  const auth = { sessionId: pair.created.sessionId, authorizationToken: approved.authorizationToken };
  const receiverAuth = { sessionId: pair.created.sessionId, authorizationToken: pair.created.authorizationToken };
  const offerRelay = once(pair.receiver, "signaling:offer");
  pair.sender.emit("signaling:offer", { ...auth, description: { type: "offer", sdp: "v=0\r\n" } });
  assert.deepEqual(await offerRelay, { sessionId: pair.created.sessionId, description: { type: "offer", sdp: "v=0\r\n" } });
  const candidate = { candidate: "candidate:1 1 UDP 2122260223 192.0.2.1 54400 typ host", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "ufrag1" };
  pair.sender.emit("signaling:ice", { ...auth, candidate });
  const senderIce = once(pair.receiver, "signaling:ice");
  const answerRelay = once(pair.sender, "signaling:answer"); pair.receiver.emit("signaling:answer", { ...receiverAuth, description: { type: "answer", sdp: "v=0\r\n" } });
  assert.deepEqual(await answerRelay, { sessionId: pair.created.sessionId, description: { type: "answer", sdp: "v=0\r\n" } });
  assert.deepEqual(await senderIce, { sessionId: pair.created.sessionId, candidate });
  // Empty end-of-candidates markers are intentionally consumed by the
  // signaling server and never passed to the native peer.
  let relayedEmpty = false; pair.sender.once("signaling:ice", () => { relayedEmpty = true; });
  pair.receiver.emit("signaling:ice", { ...receiverAuth, candidate: { candidate: "", sdpMid: null, sdpMLineIndex: null, usernameFragment: null } });
  await new Promise((resolve) => setTimeout(resolve, 25)); assert.equal(relayedEmpty, false);
});

test("M2 signaling rejects wrong roles, ordering, repeated answer, and malformed ICE", async () => {
  const { baseUrl } = await startServer(); const pair = await sessionPair(baseUrl);
  pair.receiver.emit("pairing:approve", { sessionId: pair.created.sessionId, senderId: pair.request.senderId, approved: true, authorizationToken: pair.created.authorizationToken });
  const approved = await once(pair.sender, "pairing:approved"); const auth = { sessionId: pair.created.sessionId, authorizationToken: approved.authorizationToken };
  const receiverAuth = { sessionId: pair.created.sessionId, authorizationToken: pair.created.authorizationToken };
  pair.receiver.emit("signaling:offer", { ...receiverAuth, description: { type: "offer", sdp: "v=0" } }); assert.equal((await once(pair.receiver, "session:error")).code, "invalid_state");
  pair.sender.emit("signaling:answer", { ...auth, description: { type: "answer", sdp: "v=0" } }); assert.equal((await once(pair.sender, "session:error")).code, "invalid_state");
  pair.sender.emit("signaling:ice", { ...auth, candidate: { candidate: "garbage", sdpMid: null, sdpMLineIndex: null } }); assert.equal((await once(pair.sender, "session:error")).code, "invalid_payload");
  pair.sender.emit("signaling:ice", { ...auth, candidate: { candidate: "candidate:1 1 UDP 1 192.0.2.1 5000 typ host" } }); assert.equal((await once(pair.sender, "session:error")).code, "invalid_state");
  pair.sender.emit("signaling:offer", { ...auth, description: { type: "offer", sdp: "v=0" } }); await once(pair.receiver, "signaling:offer");
  pair.sender.emit("signaling:offer", { ...auth, description: { type: "offer", sdp: "v=0" } }); assert.equal((await once(pair.sender, "session:error")).code, "invalid_state");
  pair.receiver.emit("signaling:answer", { ...receiverAuth, description: { type: "answer", sdp: "v=0" } }); await once(pair.sender, "signaling:answer");
  pair.receiver.emit("signaling:answer", { ...receiverAuth, description: { type: "answer", sdp: "v=0" } }); assert.equal((await once(pair.receiver, "session:error")).code, "invalid_state");
});

test("session:resume recovers after receiver socket reload within grace period", async () => {
  const { baseUrl } = await startServer();
  const pair = await sessionPair(baseUrl);
  pair.receiver.emit("pairing:approve", { sessionId: pair.created.sessionId, senderId: pair.request.senderId, approved: true, authorizationToken: pair.created.authorizationToken });
  const approved = await once(pair.sender, "pairing:approved");
  pair.sender.emit("signaling:offer", { sessionId: pair.created.sessionId, authorizationToken: approved.authorizationToken, description: { type: "offer", sdp: "v=0\r\n" } });
  await once(pair.receiver, "signaling:offer");

  pair.receiver.close();
  const reloadedReceiver = await connect(baseUrl);
  const peerResumedPromise = once(pair.sender, "session:peer_resumed");
  reloadedReceiver.emit("session:resume", { sessionId: pair.created.sessionId, authorizationToken: pair.created.authorizationToken });
  const resumed = await once(reloadedReceiver, "session:resumed");
  assert.equal(resumed.approved, true);
  assert.equal(resumed.role, "receiver");
  assert.deepEqual(await peerResumedPromise, { sessionId: pair.created.sessionId, role: "receiver" });

  const newOffer = once(reloadedReceiver, "signaling:offer");
  pair.sender.emit("signaling:offer", { sessionId: pair.created.sessionId, authorizationToken: approved.authorizationToken, description: { type: "offer", sdp: "v=0\r\ns=renegotiated\r\n" } });
  assert.deepEqual(await newOffer, { sessionId: pair.created.sessionId, description: { type: "offer", sdp: "v=0\r\ns=renegotiated\r\n" } });
});
