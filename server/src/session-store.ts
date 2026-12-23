import { createHash, randomBytes, randomInt } from "node:crypto";
import type { SessionState } from "@screenbridge/shared";

export interface SessionRecord {
  id: string; codeHash: string; state: SessionState; createdAt: number; expiresAt: number;
  receiverSocketId?: string; senderSocketId?: string; receiverToken: string; senderToken?: string;
  timer: NodeJS.Timeout;
  receiverDisconnectTimer?: NodeJS.Timeout;
  senderDisconnectTimer?: NodeJS.Timeout;
  revoked: boolean;
  offerStarted: boolean;
  answerSent: boolean;
  pendingIce: Array<{ role: "receiver" | "sender"; candidate: Record<string, unknown> }>;
}

export interface SessionStoreOptions { ttlMs?: number; now?: () => number; onExpire?: (session: SessionRecord) => void; }

export class SessionStore {
  readonly sessions = new Map<string, SessionRecord>();
  readonly byCode = new Map<string, string>();
  private readonly ttlMs: number; private readonly now: () => number; private readonly onExpire: ((s: SessionRecord) => void) | undefined;
  constructor(options: SessionStoreOptions = {}) { this.ttlMs = options.ttlMs ?? 10 * 60_000; this.now = options.now ?? Date.now; this.onExpire = options.onExpire; }
  create(): { session: SessionRecord; code: string } {
    let code: string; do { code = randomInt(0, 1_000_000).toString().padStart(6, "0"); } while (this.byCode.has(this.hash(code)));
    const id = randomBytes(16).toString("hex"), createdAt = this.now(), expiresAt = createdAt + this.ttlMs;
    const session = { id, codeHash: this.hash(code), state: "WAITING" as const, createdAt, expiresAt, receiverToken: randomBytes(32).toString("base64url"), timer: undefined as unknown as NodeJS.Timeout, revoked: false, offerStarted: false, answerSent: false, pendingIce: [] };
    session.timer = setTimeout(() => this.expire(id), Math.max(1, this.ttlMs)); session.timer.unref?.();
    this.sessions.set(id, session); this.byCode.set(session.codeHash, id); return { session, code };
  }
  findByCode(code: string) { return this.sessions.get(this.byCode.get(this.hash(code)) ?? ""); }
  get(id: string) { return this.sessions.get(id); }
  remove(id: string, state: "DISCONNECTED" | "EXPIRED" = "DISCONNECTED") { const s = this.sessions.get(id); if (!s) return; clearTimeout(s.timer); clearTimeout(s.receiverDisconnectTimer); clearTimeout(s.senderDisconnectTimer); s.state = state; s.revoked = true; this.sessions.delete(id); this.byCode.delete(s.codeHash); return s; }
  expire(id: string) { const s = this.remove(id, "EXPIRED"); if (s) this.onExpire?.(s); }
  static hash(value: string) { return createHash("sha256").update(value).digest("hex"); }
  private hash(value: string) { return SessionStore.hash(value); }
}
