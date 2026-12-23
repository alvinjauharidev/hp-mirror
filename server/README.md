# Signaling server

This package provides an HTTP health endpoint and the M1 Socket.IO signaling
path: temporary session creation, pairing approval, participant-scoped
authorization, SDP/ICE relay, expiry, and disconnect cleanup. It has no media
ingest/relay path, and does not accept continuous video.

## Setup and commands

From the repository root:

```sh
npm install --prefix shared
npm run build --prefix shared
npm install --prefix server
npm run typecheck --prefix shared
npm run typecheck --prefix server
npm test --prefix server
npm start --prefix server
```

The server listens on port `3001` by default. Set `PORT` to change the port and
`CORS_ORIGIN` to configure the Socket.IO CORS origin. For local development,
the default origin is `*`; production deployment must set an explicit origin and
use HTTPS/WSS termination appropriate to the deployment.

`GET /health` returns a small JSON status document. Socket.IO is attached to the
same HTTP server and supports its WebSocket and polling transports. The Android
sender is the SDP offerer; the browser receiver is the answerer. All signaling
payloads are authenticated against the socket's participant-scoped token.
