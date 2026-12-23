const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { createSignalingServer } = require("../dist/server.js");

const activeServers = new Set();

afterEach(async () => {
  await Promise.all([...activeServers].map((server) => new Promise((resolve, reject) => {
    server.socketServer.close((error) => error ? reject(error) : resolve());
  })));
  activeServers.clear();
});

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
