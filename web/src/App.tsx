import { useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  PairingApproval,
  PairingRequest,
  SessionCreated,
  SessionError,
  SessionExpired,
  SessionDisconnected,
} from '@screenbridge/shared';

type ReceiverStatus = 'idle' | 'connecting' | 'waiting' | 'pairing' | 'approved' | 'expired' | 'disconnected' | 'failed';

const signalingUrl = import.meta.env.VITE_SIGNALING_URL ?? 'http://localhost:3000';

function statusLabel(status: ReceiverStatus): string {
  return ({
    idle: 'Ready to create a session',
    connecting: 'Connecting to signaling service…',
    waiting: 'Waiting for an Android device',
    pairing: 'Pairing request received',
    approved: 'Device approved',
    expired: 'Session expired',
    disconnected: 'Session disconnected',
    failed: 'Signaling error',
  })[status];
}

export default function App() {
  const [status, setStatus] = useState<ReceiverStatus>('idle');
  const [session, setSession] = useState<SessionCreated | null>(null);
  const [pairingRequest, setPairingRequest] = useState<PairingRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const socket = useMemo<Socket>(() => io(signalingUrl, { autoConnect: false }), []);

  useEffect(() => {
    const onConnect = () => setStatus('connecting');
    const onDisconnect = () => setStatus((current) => current === 'idle' ? current : 'disconnected');
    const onCreated = (created: SessionCreated) => {
      setSession(created);
      setPairingRequest(null);
      setError(null);
      setStatus('waiting');
    };
    const onPairingRequest = (request: PairingRequest) => {
      setPairingRequest(request);
      setStatus('pairing');
    };
    const onApproved = () => setStatus('approved');
    const onRejected = () => {
      setPairingRequest(null);
      setError('The pairing request was rejected.');
      setStatus('waiting');
    };
    const onExpired = (_event: SessionExpired) => {
      setStatus('expired');
      setPairingRequest(null);
    };
    const onSessionDisconnected = (_event: SessionDisconnected) => setStatus('disconnected');
    const onError = (event: SessionError) => {
      setError(event.message);
      setStatus('failed');
    };
    const onConnectError = (event: Error) => {
      setError(`Could not connect to signaling: ${event.message}`);
      setStatus('failed');
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('session:created', onCreated);
    // The M1 server emits `pairing:requested`; the shared draft currently
    // names this event `pairing:request`. Listen to the server wire event only
    // for the approval flow (see the completion report for this ambiguity).
    socket.on('pairing:requested', onPairingRequest);
    socket.on('pairing:approved', onApproved);
    socket.on('pairing:rejected', onRejected);
    socket.on('session:expired', onExpired);
    socket.on('session:disconnected', onSessionDisconnected);
    // session:error is the M1 error envelope; it is intentionally handled even
    // though it is not an outbound event in the shared event-name union.
    socket.on('session:error', onError);
    socket.on('connect_error', onConnectError);
    return () => {
      socket.disconnect();
    };
  }, [socket]);

  useEffect(() => {
    if (!session || status === 'expired' || status === 'disconnected') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session, status]);

  const secondsLeft = session ? Math.max(0, Math.ceil((Date.parse(session.expiresAt) - now) / 1000)) : 0;

  function createSession() {
    setError(null);
    setStatus('connecting');
    if (!socket.connected) socket.connect();
    socket.emit('session:create', {});
  }

  function respondToPairing(approved: boolean) {
    if (!session || !pairingRequest) return;
    const payload: PairingApproval = {
      sessionId: session.sessionId,
      senderId: pairingRequest.senderId,
      approved,
      authorizationToken: session.authorizationToken,
    };
    socket.emit('pairing:approve', payload);
    setPairingRequest(null);
    if (!approved) setStatus('waiting');
  }

  function closeSession() {
    if (session) socket.emit('session:disconnect', {
      sessionId: session.sessionId,
      authorizationToken: session.authorizationToken,
    });
    socket.disconnect();
    setSession(null);
    setPairingRequest(null);
    setStatus('idle');
  }

  const active = Boolean(session) && status !== 'expired' && status !== 'disconnected';
  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="#home" aria-label="ScreenBridge home"><span className="brand-mark">S</span><span>screenbridge</span></a>
        <span className="environment"><span className={`status-dot ${active ? 'online' : ''}`} /> Receiver</span>
      </header>
      <section className="intro" aria-labelledby="welcome-title">
        <p className="eyebrow">DESKTOP RECEIVER</p>
        <h1 id="welcome-title">Your screen, <span>in view.</span></h1>
        <p className="lede">Create a temporary session, then approve an Android device on your local network.</p>
      </section>
      <section className="panel" aria-labelledby="session-title">
        <div className="panel-heading"><div><p className="eyebrow">SESSION</p><h2 id="session-title">{statusLabel(status)}</h2></div><span className="badge">M1 pairing</span></div>
        {session ? <div className="pairing-card" aria-live="polite">
          <span className="pairing-label">PAIRING CODE</span><strong className="pairing-code">{session.pairingCode}</strong>
          <span className="session-meta">Expires in {secondsLeft}s · session {session.sessionId}</span>
        </div> : <div className="preview" role="status"><strong>No session yet</strong><span>Create a session to show a pairing code for your Android device.</span></div>}
        {pairingRequest && <div className="request" role="alert"><div><strong>Android device wants to join</strong><span>Sender ID: {pairingRequest.senderId}</span></div><div className="request-actions"><button className="secondary" onClick={() => respondToPairing(false)}>Reject</button><button className="primary small" onClick={() => respondToPairing(true)}>Approve</button></div></div>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="checks"><div className="check-row"><span className="check-label"><span className={`tiny-dot ${socket.connected ? 'ready' : ''}`} />Signaling service</span><span className="check-state">{socket.connected ? 'Connected' : 'Not connected'}</span></div><div className="check-row"><span className="check-label"><span className={`tiny-dot ${active ? 'ready' : ''}`} />Session</span><span className="check-state">{statusLabel(status)}</span></div></div>
        {active ? <button className="start-button secondary-button" onClick={closeSession}>End session</button> : <button className="start-button" onClick={createSession} disabled={status === 'connecting'}>{status === 'connecting' ? 'Connecting…' : '＋ Create a session'}</button>}
        <p className="privacy-note">⌁ Signaling only coordinates the connection. No video is stored by ScreenBridge.</p>
      </section>
      <footer>ScreenBridge <span>·</span> Local-first screen sharing</footer>
    </main>
  );
}
