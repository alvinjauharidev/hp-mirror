/**
 * Initial, transport-neutral signaling contract for ScreenBridge.
 * The server does not implement these events as part of M0.
 */

export const signalingEventNames = [
  "session:create",
  "session:created",
  "pairing:join",
  "pairing:request",
  "pairing:approve",
  "pairing:approved",
  "pairing:rejected",
  "signaling:offer",
  "signaling:answer",
  "signaling:ice",
  "session:disconnect",
  "session:expired",
  "session:disconnected",
  "connection:failed"
] as const;

export type SignalingEventName = (typeof signalingEventNames)[number];

export type SessionState =
  | "WAITING"
  | "PAIRING_REQUESTED"
  | "AWAITING_APPROVAL"
  | "APPROVED"
  | "NEGOTIATING"
  | "CONNECTED"
  | "DISCONNECTED"
  | "EXPIRED"
  | "FAILED";

export interface SessionCreateRequest {
  // Session creation currently carries no caller-selected options.
}

export interface SessionCreated {
  sessionId: string;
  pairingCode: string;
  state: "WAITING";
  /** ISO-8601 UTC timestamp. */
  expiresAt: string;
}

export interface PairingJoinRequest {
  pairingCode: string;
}

export interface PairingRequest {
  sessionId: string;
  senderId: string;
}

export interface PairingApproval {
  sessionId: string;
  senderId: string;
  approved: boolean;
}

export interface PairingApproved {
  sessionId: string;
  /** Opaque authorization value; issuance and lifecycle are defined by M1. */
  authorizationToken: string;
}

export interface PairingRejected {
  sessionId: string;
  reason: "receiver_rejected" | "session_unavailable";
}

export interface SessionParticipantAuthorization {
  sessionId: string;
  /** Opaque, participant-scoped authorization value. */
  authorizationToken: string;
}

export interface SessionDisconnectRequest {
  sessionId: string;
  authorizationToken?: string;
}

export interface SessionExpired {
  sessionId: string;
  /** ISO-8601 UTC timestamp. */
  expiredAt: string;
}

export interface SessionDisconnected {
  sessionId: string;
  reason: "participant_disconnected" | "receiver_closed" | "sender_closed";
}

export interface ConnectionFailed {
  sessionId: string;
  code: "signaling_unavailable" | "peer_unavailable" | "negotiation_failed";
  message: string;
}

export interface SessionError {
  code:
    | "invalid_payload"
    | "not_found"
    | "expired"
    | "unauthorized"
    | "rate_limited"
    | "already_paired"
    | "invalid_state";
  message: string;
}

export interface SessionDescriptionPayload {
  type: "offer" | "answer";
  sdp: string;
}

export interface IceCandidatePayload {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
}

export interface SignalingPayloads {
  "session:create": SessionCreateRequest;
  "session:created": SessionCreated;
  "pairing:join": PairingJoinRequest;
  "pairing:request": PairingRequest;
  "pairing:approve": PairingApproval;
  "pairing:approved": PairingApproved;
  "pairing:rejected": PairingRejected;
  "signaling:offer": SessionParticipantAuthorization & {
    description: SessionDescriptionPayload & { type: "offer" };
  };
  "signaling:answer": SessionParticipantAuthorization & {
    description: SessionDescriptionPayload & { type: "answer" };
  };
  "signaling:ice": SessionParticipantAuthorization & {
    candidate: IceCandidatePayload;
  };
  "session:disconnect": SessionDisconnectRequest;
  "session:expired": SessionExpired;
  "session:disconnected": SessionDisconnected;
  "connection:failed": ConnectionFailed;
}

export type SignalingMessage = {
  [EventName in SignalingEventName]: {
    event: EventName;
    payload: SignalingPayloads[EventName];
  };
}[SignalingEventName];
