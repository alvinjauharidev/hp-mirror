import { useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import QRCode from 'qrcode';
import type {
  PairingApproval,
  PairingRequest,
  SessionCreated,
  SessionError,
  SessionExpired,
  SessionDisconnected,
} from '@screenbridge/shared';

type ReceiverStatus = 'idle' | 'connecting' | 'waiting' | 'pairing' | 'approved' | 'expired' | 'disconnected' | 'failed';
type BackdropMode = 'ambient' | 'obsidian' | 'grid';

// Keep the default aligned with the local signaling server. Deployments must
// provide VITE_SIGNALING_URL rather than inheriting a stale tunnel endpoint.
const signalingUrl = import.meta.env.VITE_SIGNALING_URL ?? 'https://flavor-paso-photographers-doe.trycloudflare.com';
const SESSION_STORAGE_KEY = 'screenbridge.receiver.session';

interface StoredSession {
  session: SessionCreated;
  approved: boolean;
}

function loadStoredSession(): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.session?.sessionId || !parsed?.session?.authorizationToken) return null;
    if (Date.parse(parsed.session.expiresAt) <= Date.now()) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveStoredSession(session: SessionCreated, approved: boolean) {
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ session, approved }));
  } catch {
    // Ignore storage quota/privacy-mode errors.
  }
}

function clearStoredSession() {
  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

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

function compactStatusLabel(status: ReceiverStatus, hasVideo: boolean): string {
  if (hasVideo) return 'Connected';
  return ({
    idle: 'Idle',
    connecting: 'Connecting',
    waiting: 'Waiting',
    pairing: 'Pairing',
    approved: 'Approved',
    expired: 'Expired',
    disconnected: 'Disconnected',
    failed: 'Error',
  })[status];
}

function statusTone(status: ReceiverStatus, hasVideo: boolean): 'muted' | 'amber' | 'emerald' | 'red' {
  if (hasVideo) return 'emerald';
  if (status === 'connecting' || status === 'waiting' || status === 'pairing' || status === 'approved') return 'amber';
  if (status === 'failed' || status === 'expired') return 'red';
  return 'muted';
}

function backdropLabel(mode: BackdropMode): string {
  return ({
    ambient: 'Backdrop: Ambient Glow',
    obsidian: 'Backdrop: Pure Obsidian',
    grid: 'Backdrop: Studio Grid',
  })[mode];
}

export default function App() {
  const initialStored = useMemo(() => loadStoredSession(), []);
  const [status, setStatus] = useState<ReceiverStatus>(
    initialStored ? (initialStored.approved ? 'approved' : 'waiting') : 'idle',
  );
  const [session, setSession] = useState<SessionCreated | null>(initialStored?.session ?? null);
  const [pairingRequest, setPairingRequest] = useState<PairingRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [signalState, setSignalState] = useState(initialStored ? 'Resuming session…' : 'Idle');
  const [iceState, setIceState] = useState('—');
  const [peerState, setPeerState] = useState('Not started');
  const [remoteVideo, setRemoteVideo] = useState<MediaStream | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [videoFit, setVideoFit] = useState<'contain' | 'cover'>('contain');
  const [backdropMode, setBackdropMode] = useState<BackdropMode>('ambient');
  const [pairMode, setPairMode] = useState<'qr' | 'code'>('qr');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [landscape, setLandscape] = useState(false);
  const [streamMeta, setStreamMeta] = useState<string>('WebRTC · Local');
  const sessionRef = useRef<SessionCreated | null>(initialStored?.session ?? null);
  // The approval event carries the sender-scoped token used to authenticate
  // signaling received from Android. It is distinct from the receiver token
  // in SessionCreated, which is used for all browser-originated messages.
  const senderAuthorizationTokenRef = useRef<string | null>(null);
  const approvedRef = useRef(initialStored?.approved ?? false);
  const disposePeerRef = useRef<(() => void) | null>(null);
  const deviceRef = useRef<HTMLDivElement | null>(null);
  const diagnosticsRef = useRef<HTMLDivElement | null>(null);
  const ambientVideoRef = useRef<HTMLVideoElement | null>(null);
  sessionRef.current = session;
  const socket = useMemo<Socket>(
    () => io(signalingUrl, { autoConnect: false, reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 5000 }),
    [],
  );

  useEffect(() => {
    const video = document.getElementById('remote-video') as HTMLVideoElement | null;
    if (video) {
      video.muted = true;
      video.srcObject = remoteVideo;
      if (remoteVideo) void video.play().then(() => setError(null)).catch(() => setError('Video autoplay was blocked. Tap the screen to play.'));
    }
    const ambient = ambientVideoRef.current;
    if (ambient) {
      ambient.muted = true;
      ambient.srcObject = remoteVideo;
      if (remoteVideo) void ambient.play().catch(() => undefined);
    }
    return () => {
      if (video) video.srcObject = null;
      if (ambient) ambient.srcObject = null;
    };
  }, [remoteVideo]);

  useEffect(() => {
    if (!remoteVideo) {
      setStreamMeta('WebRTC · Local');
      return;
    }
    const updateMeta = () => {
      const video = document.getElementById('remote-video') as HTMLVideoElement | null;
      const track = remoteVideo.getVideoTracks()[0];
      const settings = track?.getSettings();
      const width = video?.videoWidth || settings?.width || 0;
      const height = video?.videoHeight || settings?.height || 0;
      const fps = settings?.frameRate ? Math.round(settings.frameRate) : 0;
      if (width > 0 && height > 0) {
        setStreamMeta(fps > 0 ? `${width}×${height} · ${fps}fps` : `${width}×${height}`);
      } else {
        setStreamMeta('WebRTC · Live');
      }
    };
    updateMeta();
    const timer = window.setInterval(updateMeta, 1500);
    return () => window.clearInterval(timer);
  }, [remoteVideo]);

  useEffect(() => {
    if (!session?.pairingCode) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(`screenbridge://pair?code=${session.pairingCode}`, {
      width: 240,
      margin: 1,
      color: { dark: '#0A0A0C', light: '#FFFFFF' },
    }).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    }).catch(() => {
      if (!cancelled) setQrDataUrl(null);
    });
    return () => { cancelled = true; };
  }, [session?.pairingCode]);

  useEffect(() => {
    if (!diagnosticsOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (diagnosticsRef.current && !diagnosticsRef.current.contains(event.target as Node)) {
        setDiagnosticsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [diagnosticsOpen]);

  useEffect(() => {
    const onConnect = () => {
      const activeSession = sessionRef.current;
      if (activeSession) {
        setSignalState('Resuming session…');
        socket.emit('session:resume', {
          sessionId: activeSession.sessionId,
          authorizationToken: activeSession.authorizationToken,
        });
      } else {
        setStatus('connecting');
      }
    };
    const onDisconnect = () => {
      if (sessionRef.current) {
        setSignalState('Signaling disconnected; reconnecting…');
      }
    };
    const onCreated = (created: SessionCreated) => {
      sessionRef.current = created;
      saveStoredSession(created, false);
      setSession(created);
      setPairingRequest(null);
      setError(null);
      setStatus('waiting');
    };
    const onPairingRequest = (request: PairingRequest) => {
      setPairingRequest(request);
      setStatus('pairing');
    };
    const onApproved = (approval: { sessionId: string; authorizationToken?: string }) => {
      if (approval.sessionId !== sessionRef.current?.sessionId) return;
      approvedRef.current = true;
      if (sessionRef.current) saveStoredSession(sessionRef.current, true);
      senderAuthorizationTokenRef.current = approval.authorizationToken ?? null;
      setSignalState('Pairing approved; waiting for Android offer');
      setStatus('approved');
    };
    const onResumed = (resumed: { sessionId: string; approved: boolean }) => {
      if (resumed.sessionId !== sessionRef.current?.sessionId) return;
      approvedRef.current = Boolean(resumed.approved);
      if (sessionRef.current) saveStoredSession(sessionRef.current, approvedRef.current);
      setError(null);
      setStatus(resumed.approved ? 'approved' : 'waiting');
      if (resumed.approved) {
        disposePeer();
        setSignalState('Session resumed; waiting for Android offer');
      } else {
        setSignalState('Session resumed; waiting for Android');
      }
    };
    const onRejected = () => {
      approvedRef.current = false;
      if (sessionRef.current) saveStoredSession(sessionRef.current, false);
      senderAuthorizationTokenRef.current = null;
      setPairingRequest(null);
      setError('The pairing request was rejected.');
      setStatus('waiting');
    };
    const onExpired = (event: SessionExpired) => {
      if (event.sessionId !== sessionRef.current?.sessionId) return;
      approvedRef.current = false;
      senderAuthorizationTokenRef.current = null;
      clearStoredSession();
      disposePeer();
      sessionRef.current = null;
      setSession(null);
      setStatus('expired');
      setPairingRequest(null);
    };
    const onSessionDisconnected = (event: SessionDisconnected) => {
      if (event.sessionId !== sessionRef.current?.sessionId) return;
      approvedRef.current = false;
      senderAuthorizationTokenRef.current = null;
      clearStoredSession();
      disposePeer();
      sessionRef.current = null;
      setSession(null);
      setStatus('disconnected');
    };
    const onError = (event: SessionError) => {
      if (['not_found', 'expired', 'unauthorized'].includes(event.code) && sessionRef.current) {
        clearStoredSession();
        approvedRef.current = false;
        sessionRef.current = null;
        setSession(null);
        disposePeer();
      }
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
      if (pc && (pc.connectionState === 'closed' || pc.connectionState === 'failed')) disposePeer();
      if (pc || !sessionRef.current || !approvedRef.current) return;
      const current = sessionRef.current;
      activeSessionId = current.sessionId;
      pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.ontrack = (event) => {
        const receiver = event.receiver as RTCRtpReceiver & { playoutDelayHint?: number; jitterBufferTarget?: number | null };
        if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
        if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
        const stream = event.streams[0] ?? new MediaStream([event.track]);
        setRemoteVideo(stream);
      };
      pc.onicecandidate = (event) => { if (event.candidate && activeSessionId && current.authorizationToken) socket.emit('signaling:ice', { sessionId: activeSessionId, authorizationToken: current.authorizationToken, candidate: event.candidate.toJSON() }); };
      pc.onconnectionstatechange = () => setPeerState(pc?.connectionState ?? 'Closed');
      pc.oniceconnectionstatechange = () => setIceState(pc?.iceConnectionState ?? 'closed');
      setPeerState(pc.connectionState); setSignalState('Negotiating');
    };
    const flushIce = async () => { if (!pc?.remoteDescription) return; for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c); };
    const onOffer = async (p: { sessionId: string; description: RTCSessionDescriptionInit }) => {
      const current = sessionRef.current;
      if (!current || !approvedRef.current || p.sessionId !== current.sessionId || p.description?.type !== 'offer') return;
      try { startPeer(); if (!pc) return; await pc.setRemoteDescription(p.description); await flushIce(); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); socket.emit('signaling:answer', { sessionId: activeSessionId, authorizationToken: current.authorizationToken, description: { type: 'answer', sdp: answer.sdp } }); setSignalState('Answer sent'); }
      catch (e) { setError(`WebRTC negotiation failed: ${String(e)}`); setSignalState('Failed'); disposePeer(); }
    };
    const onIce = async (p: { sessionId: string; candidate: RTCIceCandidateInit }) => {
      if (!sessionRef.current || !approvedRef.current || p.sessionId !== sessionRef.current.sessionId) return;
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
    socket.on('session:resumed', onResumed);
    socket.on('signaling:offer', onOffer);
    socket.on('signaling:ice', onIce);
    socket.on('pairing:rejected', onRejected);
    socket.on('session:expired', onExpired);
    socket.on('session:disconnected', onSessionDisconnected);
    // session:error is the M1 error envelope; it is intentionally handled even
    // though it is not an outbound event in the shared event-name union.
    socket.on('session:error', onError);
    socket.on('connect_error', onConnectError);
    if (sessionRef.current && !socket.connected) socket.connect();
    return () => {
      disposePeer();
      approvedRef.current = false;
      senderAuthorizationTokenRef.current = null;
      disposePeerRef.current = null;
      socket.off('connect', onConnect); socket.off('disconnect', onDisconnect); socket.off('session:created', onCreated);
      socket.off('pairing:requested', onPairingRequest); socket.off('pairing:approved', onApproved);
      socket.off('session:resumed', onResumed);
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
    if (approved) {
      approvedRef.current = true;
      saveStoredSession(session, true);
      setSignalState('Pairing approved; waiting for Android offer');
      setStatus('approved');
    } else {
      approvedRef.current = false;
      saveStoredSession(session, false);
      setStatus('waiting');
    }
  }

  function closeSession() {
    // Explicit local shutdown must release the peer immediately; the server
    // only notifies the other participant after session teardown.
    clearStoredSession();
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

  async function copyPairingCode() {
    if (!session?.pairingCode) return;
    try {
      await navigator.clipboard.writeText(session.pairingCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard permission errors.
    }
  }

  function captureScreenshot() {
    const video = document.getElementById('remote-video') as HTMLVideoElement | null;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const link = document.createElement('a');
    link.download = `screenbridge-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  function cycleBackdropMode() {
    setBackdropMode((mode) => (mode === 'ambient' ? 'obsidian' : mode === 'obsidian' ? 'grid' : 'ambient'));
  }

  function toggleFullscreen() {
    const target = deviceRef.current;
    if (!target) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void target.requestFullscreen().catch(() => undefined);
    }
  }

  const active = Boolean(session) && status !== 'expired' && status !== 'disconnected';
  const hasVideo = Boolean(remoteVideo);
  const tone = statusTone(status, hasVideo);
  const showGrid = backdropMode === 'ambient' || backdropMode === 'grid';
  const showIdleGlow = backdropMode !== 'obsidian' && (!hasVideo || backdropMode === 'grid');
  const showAmbientVideo = backdropMode === 'ambient' && hasVideo;

  return (
    <main className={`stage backdrop-${backdropMode}`}>
      {/* Studio Canvas Layers */}
      <div className={`ambient-idle-glow ${showIdleGlow ? '' : 'hidden'}`} aria-hidden="true" />
      <div className={`ambient-video-layer ${showAmbientVideo ? 'visible' : ''}`} aria-hidden="true">
        <video ref={ambientVideoRef} className="ambient-video" autoPlay muted playsInline />
      </div>
      <div className={`studio-dot-grid ${showGrid ? '' : 'hidden'}`} aria-hidden="true" />

      {/* Top-Left Minimal Status Pill */}
      <div className="floating-status-wrap">
        <div className="glass-pill">
          <span className={`status-dot ${tone}`} />
          <span className="pill-brand">ScreenBridge</span>
          <span className="pill-sep" />
          <span>{compactStatusLabel(status, hasVideo)}</span>
        </div>
      </div>

      {/* Top-Right Telemetry & Diagnostics Pill */}
      <div className="floating-telemetry-wrap" ref={diagnosticsRef}>
        <button
          type="button"
          className="glass-pill clickable"
          onClick={() => setDiagnosticsOpen((open) => !open)}
          aria-expanded={diagnosticsOpen}
          aria-label="Toggle WebRTC diagnostics"
        >
          <span className="telemetry-mono">{streamMeta}</span>
        </button>

        {diagnosticsOpen && (
          <div className="diagnostics-popover" role="dialog" aria-label="WebRTC diagnostics">
            <div className="diag-header">
              <span className="diag-title">Diagnostics</span>
              <span className="diag-badge">M2 WebRTC</span>
            </div>
            <div className="diag-list">
              <div className="diag-row">
                <span className="diag-label">
                  <span className={`tiny-dot ${socket.connected ? 'ready' : ''}`} />
                  Signaling service
                </span>
                <span className="diag-value">{socket.connected ? 'Connected' : 'Not connected'}</span>
              </div>
              <div className="diag-row">
                <span className="diag-label">
                  <span className={`tiny-dot ${active ? 'ready' : ''}`} />
                  Session
                </span>
                <span className="diag-value">{statusLabel(status)}</span>
              </div>
              <div className="diag-row">
                <span className="diag-label">Signaling</span>
                <span className="diag-value">{signalState}</span>
              </div>
              <div className="diag-row">
                <span className="diag-label">ICE</span>
                <span className="diag-value">{iceState}</span>
              </div>
              <div className="diag-row">
                <span className="diag-label">Peer connection</span>
                <span className="diag-value">{peerState}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Centerpiece: Refined 3D Titanium Device Frame + Floating Studio Rail */}
      <div className={`device-stage ${landscape ? 'landscape' : ''}`} ref={deviceRef}>
        <div className="iphone-chassis">
          <div className="iphone-chassis-inner">
            <span className="side-btn btn-action" aria-hidden="true" />
            <span className="side-btn btn-vol-up" aria-hidden="true" />
            <span className="side-btn btn-vol-down" aria-hidden="true" />
            <span className="side-btn btn-power" aria-hidden="true" />

            <div className="iphone-bezel">
              <div className="iphone-screen">
                <div className={`dynamic-island ${hasVideo ? 'streaming' : ''}`} aria-hidden="true">
                  <span className="island-lens" />
                </div>

                <video
                  id="remote-video"
                  className={`remote-video ${videoFit === 'cover' ? 'fit-cover' : 'fit-contain'} ${hasVideo ? '' : 'hidden'}`}
                  autoPlay
                  muted
                  playsInline
                  onClick={(event) => {
                    void event.currentTarget.play().then(() => setError(null)).catch(() => undefined);
                  }}
                  onPlaying={() => setError(null)}
                  aria-label="Remote Android screen"
                />

                {!hasVideo && (
                  <div className="screen-center">
                    {!active ? (
                      <>
                        <div className="brand-mark-subtle" aria-hidden="true">
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="6" y="2" width="12" height="20" rx="3" />
                            <path d="M10 18h4" />
                          </svg>
                        </div>
                        <button
                          type="button"
                          className="cta-pill"
                          onClick={createSession}
                          disabled={status === 'connecting'}
                        >
                          {status === 'connecting' ? 'Connecting…' : 'Create Session'}
                        </button>
                      </>
                    ) : (
                      <>
                        {session && !pairingRequest && (
                          <div className="pair-mode-switch" role="tablist" aria-label="Pairing mode">
                            <button
                              type="button"
                              role="tab"
                              aria-selected={pairMode === 'qr'}
                              className={`pair-mode-btn ${pairMode === 'qr' ? 'active' : ''}`}
                              onClick={() => setPairMode('qr')}
                            >
                              QR Code
                            </button>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={pairMode === 'code'}
                              className={`pair-mode-btn ${pairMode === 'code' ? 'active' : ''}`}
                              onClick={() => setPairMode('code')}
                            >
                              Pairing Code
                            </button>
                          </div>
                        )}

                        {session && (
                          pairMode === 'qr' && qrDataUrl && !pairingRequest ? (
                            <div className="pairing-block" aria-live="polite">
                              <div className="qr-card">
                                <img className="qr-image" src={qrDataUrl} alt={`Pairing QR code ${session.pairingCode}`} />
                              </div>
                              <span className="copy-hint">Scan with ScreenBridge app</span>
                            </div>
                          ) : (
                            <div className="pairing-block" aria-live="polite">
                              <button
                                type="button"
                                className="pairing-code-btn"
                                onClick={copyPairingCode}
                                title="Copy pairing code"
                              >
                                {session.pairingCode}
                              </button>
                              <span className={`copy-hint ${copied ? 'copied' : ''}`}>
                                {copied ? 'Copied' : 'Tap to copy'}
                              </span>
                            </div>
                          )
                        )}

                        {pairingRequest ? (
                          <div className="approval-sheet" role="alert">
                            <div className="approval-text">
                              <strong>Device wants to join</strong>
                              <span>{pairingRequest.senderId}</span>
                            </div>
                            <div className="approval-actions">
                              <button type="button" className="btn-reject" onClick={() => respondToPairing(false)}>
                                Reject
                              </button>
                              <button type="button" className="btn-approve" onClick={() => respondToPairing(true)}>
                                Approve
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="waiting-indicator">
                            <span className={`status-dot ${tone}`} />
                            <span>{status === 'approved' ? 'Starting stream…' : 'Waiting for device...'}</span>
                          </div>
                        )}

                        <span className="expiry-meta">{secondsLeft}s</span>
                      </>
                    )}
                  </div>
                )}

                {error && (
                  <div className="screen-error" role="alert">
                    {error}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Floating Studio Rail next to the phone */}
        <div className="studio-rail" role="toolbar" aria-label="Studio controls">
          {hasVideo && (
            <button
              type="button"
              className="rail-btn"
              onClick={captureScreenshot}
              data-tooltip="Capture Screenshot"
              aria-label="Capture Screenshot"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                <circle cx="12" cy="13" r="3" />
              </svg>
            </button>
          )}

          <button
            type="button"
            className="rail-btn"
            onClick={cycleBackdropMode}
            data-tooltip={backdropLabel(backdropMode)}
            aria-label={backdropLabel(backdropMode)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2" />
              <path d="M12 20v2" />
              <path d="m4.93 4.93 1.41 1.41" />
              <path d="m17.66 17.66 1.41 1.41" />
              <path d="M2 12h2" />
              <path d="M20 12h2" />
              <path d="m6.34 17.66-1.41 1.41" />
              <path d="m19.07 4.93-1.41 1.41" />
            </svg>
          </button>

          <button
            type="button"
            className="rail-btn"
            onClick={() => setLandscape((v) => !v)}
            data-tooltip={landscape ? 'Portrait Frame' : 'Landscape Frame'}
            aria-label="Rotate frame"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
          </button>

          {hasVideo && (
            <>
              <button
                type="button"
                className="rail-btn"
                onClick={() => setVideoFit((fit) => (fit === 'contain' ? 'cover' : 'contain'))}
                data-tooltip={videoFit === 'contain' ? 'Fill Screen' : 'Fit Screen'}
                aria-label={videoFit === 'contain' ? 'Fill Screen' : 'Fit Screen'}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M8 9h8v6H8z" />
                </svg>
              </button>

              <button
                type="button"
                className="rail-btn"
                onClick={toggleFullscreen}
                data-tooltip="Fullscreen"
                aria-label="Fullscreen"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                  <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                  <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                  <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                </svg>
              </button>
            </>
          )}

          {active && (
            <>
              <span className="rail-divider" aria-hidden="true" />
              <button
                type="button"
                className="rail-btn danger"
                onClick={closeSession}
                data-tooltip="End Session"
                aria-label="End Session"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
