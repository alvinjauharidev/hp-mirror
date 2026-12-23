# Shared signaling contract (M0 draft)

`src/index.ts` is the initial event and payload contract based on the event
baseline in `TDD.md`. It is transport-neutral: the Socket.IO adapter may pass
the payload directly as the event argument, while `SignalingMessage` is
available for logging, tests, or other adapters that need a tagged value.

This is a compile-time contract, not an implemented protocol. In particular,
M0 does not implement session creation, pairing, authorization, validation,
expiration, membership, signaling relay, or cleanup. M1 must validate token
issuance/rotation, acknowledgement and error delivery semantics, pairing
rate-limit behavior, and whether payload fields need adjustment before clients
depend on them. Timestamps are ISO-8601 UTC strings. Authorization tokens are
opaque and participant-scoped; their lifecycle is intentionally unspecified.

Build/typecheck:

```sh
npm install --prefix shared
npm run typecheck --prefix shared
npm run build --prefix shared
```
