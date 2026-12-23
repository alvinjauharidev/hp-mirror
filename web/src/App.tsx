import { useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  PairingApproval,
  PairingApproved,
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
  const [signalState, setSignalState] = useState('Idle');
  const [iceState, setIceState] = useState('—');
  const [peerState, setPeerState] = useState('Not started');
  const [remoteVideo, setRemoteVideo] = useState<MediaStream | null>(null);
  const sessionRef = useRef<SessionCreated | null>(null);
  // The approval event carries the sender-scoped token used to authenticate
  // signaling received from Android. It is distinct from the receiver token
  // in SessionCreated, which is used for all browser-originated messages.
  const senderAuthorizationTokenRef = useRef<string | null>(null);
  const approvedRef = useRef(false);
  const disposePeerRef = useRef<(() => void) | null>(null);
  sessionRef.current = session;
  const socket = useMemo<Socket>(() => io(signalingUrl, { autoConnect: false }), []);

  useEffect(() => {
    const video = document.getElementById('remote-video') as HTMLVideoElement | null;
    if (!video) return;
    video.srcObject = remoteVideo;
    if (remoteVideo) void video.play().catch(() => setError('Video autoplay was blocked. Press play on the video.'));
    return () => { video.srcObject = null; };
  }, [remoteVideo]);

  useEffect(() => {
    const onConnect = () => setStatus('connecting');
    const onDisconnect = () => { approvedRef.current = false; senderAuthorizationTokenRef.current = null; disposePeer(); sessionRef.current = null; setSession(null); setStatus((current) => current === 'idle' ? current : 'disconnected'); };
    const onCreated = (created: SessionCreated) => {
      sessionRef.current = created;
      setSession(created);
      setPairingRequest(null);
      setError(null);
      setStatus('waiting');
    };
    const onPairingRequest = (request: PairingRequest) => {
      setPairingRequest(request);
      setStatus('pairing');
    };
    const onApproved = (approval: PairingApproved) => {
      if (approval.sessionId !== sessionRef.current?.sessionId) return;
      approvedRef.current = true;
      senderAuthorizationTokenRef.current = approval.authorizationToken;
      setSignalState('Pairing approved; waiting for Android offer');
      setStatus('approved');
    };
    const onRejected = () => {
      approvedRef.current = false;
      senderAuthorizationTokenRef.current = null;
      setPairingRequest(null);
      setError('The pairing request was rejected.');
      setStatus('waiting');
    };
    const onExpired = (event: SessionExpired) => {
      if (event.sessionId !== sessionRef.current?.sessionId) return;
      approvedRef.current = false;
      senderAuthorizationTokenRef.current = null;
      disposePeer();
      sessionRef.current = null;
      setSession(null);
      setStatus('expired');
      setPairingRequest(null);
    };
    const onSessionDisconnected = (event: SessionDisconnected) => { if (event.sessionId !== sessionRef.current?.sessionId) return; approvedRef.current = false; senderAuthorizationTokenRef.current = null; disposePeer(); sessionRef.current = null; setSession(null); setStatus('disconnected'); };
    const onError = (event: SessionError) => {
      setError(event.message);
      setStatus('failed');
    };
    const onConnectError = (event: Error) => {
      setError(`Could not connect to signaling: ${event.message}`);
      setStatus('failed');
    };

    let pc: RTCPeerConnection | null = null;
    let activeSessionId: string | null = null;
    let pendingIce: RTCIceCandidateInit[] = [];
    const disposePeer = () => {
      if (pc) {
        pc.ontrack = null; pc.onicecandidate = null; pc.onconnectionstatechange = null; pc.oniceconnectionstatechange = null;
        pc.getReceivers().forEach((r) => r.track?.stop()); pc.close(); pc = null;
      }
      pendingIce = []; setRemoteVideo(null); setPeerState('Closed'); setIceState('—');
    };
    disposePeerRef.current = disposePeer;
    const startPeer = () => {
      if (pc || !sessionRef.current || !approvedRef.current) return;
      const current = sessionRef.current;
      activeSessionId = current.sessionId;
      pc = new RTCPeerConnection();
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.ontrack = (event) => { const stream = event.streams[0] ?? new MediaStream([event.track]); setRemoteVideo(stream); };
      pc.onicecandidate = (event) => { if (event.candidate && activeSessionId && current.authorizationToken) socket.emit('signaling:ice', { sessionId: activeSessionId, authorizationToken: current.authorizationToken, candidate: event.candidate.toJSON() }); };
      pc.onconnectionstatechange = () => setPeerState(pc?.connectionState ?? 'Closed');
      pc.oniceconnectionstatechange = () => setIceState(pc?.iceConnectionState ?? 'closed');
      setPeerState(pc.connectionState); setSignalState('Negotiating');
    };
    const flushIce = async () => { if (!pc?.remoteDescription) return; for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c); };
    const onOffer = async (p: { sessionId: string; authorizationToken: string; description: RTCSessionDescriptionInit }) => {
      const current = sessionRef.current;
      if (!current || !approvedRef.current || p.sessionId !== current.sessionId || p.authorizationToken !== senderAuthorizationTokenRef.current || p.description?.type !== 'offer') return;
      try { startPeer(); if (!pc) return; await pc.setRemoteDescription(p.description); await flushIce(); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); socket.emit('signaling:answer', { sessionId: activeSessionId, authorizationToken: current.authorizationToken, description: { type: 'answer', sdp: answer.sdp } }); setSignalState('Answer sent'); }
      catch (e) { setError(`WebRTC negotiation failed: ${String(e)}`); setSignalState('Failed'); disposePeer(); }
    };
    const onIce = async (p: { sessionId: string; authorizationToken: string; candidate: RTCIceCandidateInit }) => {
      if (!sessionRef.current || !approvedRef.current || p.sessionId !== sessionRef.current.sessionId || p.authorizationToken !== senderAuthorizationTokenRef.current) return;
      try { if (!pc || !pc.remoteDescription) pendingIce.push(p.candidate); else await pc.addIceCandidate(p.candidate); } catch (e) { setError(`Could not apply ICE candidate: ${String(e)}`); }
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('session:created', onCreated);
    // The M1 server emits `pairing:requested`; the shared draft currently
    // names this event `pairing:request`. Listen to the server wire event only
    // for the approval flow (see the completion report for this ambiguity).
    socket.on('pairing:requested', onPairingRequest);
    socket.on('pairing:approved', onApproved);
    socket.on('signaling:offer', onOffer);
    socket.on('signaling:ice', onIce);
    socket.on('pairing:rejected', onRejected);
    socket.on('session:expired', onExpired);
    socket.on('session:disconnected', onSessionDisconnected);
    // session:error is the M1 error envelope; it is intentionally handled even
    // though it is not an outbound event in the shared event-name union.
    socket.on('session:error', onError);
    socket.on('connect_error', onConnectError);
    return () => {
      disposePeer();
      approvedRef.current = false;
      senderAuthorizationTokenRef.current = null;
      disposePeerRef.current = null;
      socket.off('connect', onConnect); socket.off('disconnect', onDisconnect); socket.off('session:created', onCreated);
      socket.off('pairing:requested', onPairingRequest); socket.off('pairing:approved', onApproved);
      socket.off('signaling:offer', onOffer); socket.off('signaling:ice', onIce);
      socket.off('pairing:rejected', onRejected); socket.off('session:expired', onExpired); socket.off('session:disconnected', onSessionDisconnected);
      socket.off('session:error', onError); socket.off('connect_error', onConnectError); socket.disconnect();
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
    // Explicit local shutdown must release the peer immediately; the server
    // only notifies the other participant after session teardown.
    disposePeerRef.current?.();
    approvedRef.current = false;
    setRemoteVideo(null); setPeerState('Closed'); setIceState('—'); setSignalState('Ended');
    senderAuthorizationTokenRef.current = null;
    if (session) socket.emit('session:disconnect', {
      sessionId: session.sessionId,
      authorizationToken: session.authorizationToken,
    });
    socket.disconnect();
    setSession(null);
    sessionRef.current = null;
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
        <div className="panel-heading"><div><p className="eyebrow">SESSION</p><h2 id="session-title">{statusLabel(status)}</h2></div><span className="badge">M2 WebRTC</span></div>
        {session ? <div className="pairing-card" aria-live="polite">
          <span className="pairing-label">PAIRING CODE</span><strong className="pairing-code">{session.pairingCode}</strong>
          <span className="session-meta">Expires in {secondsLeft}s · session {session.sessionId}</span>
        </div> : <div className="preview" role="status"><strong>No session yet</strong><span>Create a session to show a pairing code for your Android device.</span></div>}
        <div className="video-frame">
          <video id="remote-video" autoPlay playsInline controls aria-label="Remote Android screen" />
          {!remoteVideo && <div className="video-placeholder"><strong>Waiting for Android video</strong><span>Android capture integration is pending. No test or mock stream is used.</span></div>}
        </div>
        {pairingRequest && <div className="request" role="alert"><div><strong>Android device wants to join</strong><span>Sender ID: {pairingRequest.senderId}</span></div><div className="request-actions"><button className="secondary" onClick={() => respondToPairing(false)}>Reject</button><button className="primary small" onClick={() => respondToPairing(true)}>Approve</button></div></div>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="checks"><div className="check-row"><span className="check-label"><span className={`tiny-dot ${socket.connected ? 'ready' : ''}`} />Signaling service</span><span className="check-state">{socket.connected ? 'Connected' : 'Not connected'}</span></div><div className="check-row"><span className="check-label"><span className={`tiny-dot ${active ? 'ready' : ''}`} />Session</span><span className="check-state">{statusLabel(status)}</span></div><div className="check-row"><span className="check-label">Signaling</span><span className="check-state">{signalState}</span></div><div className="check-row"><span className="check-label">ICE</span><span className="check-state">{iceState}</span></div><div className="check-row"><span className="check-label">Peer connection</span><span className="check-state">{peerState}</span></div></div>
        {active ? <button className="start-button secondary-button" onClick={closeSession}>End session</button> : <button className="start-button" onClick={createSession} disabled={status === 'connecting'}>{status === 'connecting' ? 'Connecting…' : '＋ Create a session'}</button>}
        <p className="privacy-note">⌁ Signaling only coordinates the connection. No video is stored by ScreenBridge.</p>
      </section>
      <footer>ScreenBridge <span>·</span> Local-first screen sharing</footer>
    </main>
  );
}
