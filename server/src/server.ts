import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { Server as SocketServer } from "socket.io";

export interface ServerConfig {
  corsOrigin: string;
  serviceName: string;
  version: string;
}

export interface SignalingServer {
  httpServer: HttpServer;
  socketServer: SocketServer;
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

  const socketServer = new SocketServer(httpServer, {
    cors: { origin: config.corsOrigin },
    maxHttpBufferSize: 64 * 1024,
    // Polling remains enabled for broad local development compatibility; WebRTC
    // media is never accepted or relayed by this server.
    transports: ["websocket", "polling"]
  });

  // M0 deliberately registers no application signaling handlers. Socket.IO
  // establishes transports only; M1 owns the session/pairing state machine.
  return { httpServer, socketServer };
}
