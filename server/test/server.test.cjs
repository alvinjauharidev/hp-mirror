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
  assert.deepEqual(await relay, { sessionId: created.sessionId, authorizationToken: approved.authorizationToken, description: { type: "offer", sdp: "v=0" } });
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
  const short = createSignalingServer({ corsOrigin: "*", serviceName: "test", version: "test", sessionTtlMs: 20 }); activeServers.add(short);
  await new Promise((resolve, reject) => short.httpServer.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  const receiver = await connect(`http://127.0.0.1:${short.httpServer.address().port}`); receiver.emit("session:create"); const created = await once(receiver, "session:created");
  assert.equal((await once(receiver, "session:expired")).sessionId, created.sessionId);
});
