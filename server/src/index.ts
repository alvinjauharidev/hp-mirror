import { createSignalingServer } from "./server.js";

const port = Number.parseInt(process.env.PORT ?? "3001", 10);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  throw new Error("PORT must be an integer between 0 and 65535");
}

const server = createSignalingServer({
  corsOrigin: process.env.CORS_ORIGIN ?? "*",
  serviceName: "screenbridge-signaling",
  version: "0.1.0"
});

server.httpServer.listen(port, () => {
  const address = server.httpServer.address();
  const boundPort = typeof address === "object" && address !== null ? address.port : port;
  console.log(`ScreenBridge signaling foundation listening on port ${boundPort}`);
});

let shuttingDown = false;
const shutdown = (): void => {
  if (shuttingDown) return;
  shuttingDown = true;

  server.socketServer.close(() => {
    console.log("ScreenBridge signaling foundation stopped");
    process.exitCode = 0;
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
