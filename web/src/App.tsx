const checks = [
  { label: 'Browser receiver', state: 'Ready' },
  { label: 'Signaling service', state: 'Not connected' },
  { label: 'WebRTC session', state: 'Not started' },
];

export default function App() {
  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="#home" aria-label="ScreenBridge home">
          <span className="brand-mark" aria-hidden="true">S</span>
          <span>screenbridge</span>
        </a>
        <span className="environment"><span className="status-dot" /> Receiver foundation</span>
      </header>

      <section className="intro" aria-labelledby="welcome-title">
        <p className="eyebrow">DESKTOP RECEIVER</p>
        <h1 id="welcome-title">Your screen, <span>in view.</span></h1>
        <p className="lede">ScreenBridge connects an Android device to this browser over your local network.</p>
      </section>

      <section className="panel" aria-labelledby="session-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">SESSION</p>
            <h2 id="session-title">Receiver is ready</h2>
          </div>
          <span className="badge">Foundation</span>
        </div>

        <div className="preview" role="status" aria-label="No screen is being received">
          <div className="preview-icon" aria-hidden="true">
            <svg viewBox="0 0 48 48" fill="none"><rect x="7" y="8" width="34" height="25" rx="3" stroke="currentColor" strokeWidth="2"/><path d="M18 40h12M24 33v7" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M18 20h12M24 14v12" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" opacity=".7"/></svg>
          </div>
          <strong>No device connected</strong>
          <span>Live screen preview will appear here after signaling and WebRTC are implemented.</span>
          <span className="preview-note">No video source is active in this foundation build.</span>
        </div>

        <div className="checks" aria-label="Receiver component status">
          {checks.map((check) => (
            <div className="check-row" key={check.label}>
              <span className="check-label"><span className={check.state === 'Ready' ? 'tiny-dot ready' : 'tiny-dot'} />{check.label}</span>
              <span className="check-state">{check.state}</span>
            </div>
          ))}
        </div>

        <button className="start-button" type="button" disabled title="Session creation is not implemented yet">
          <span aria-hidden="true">＋</span> Start a session <span className="coming-soon">Coming soon</span>
        </button>
        <p className="privacy-note"><span aria-hidden="true">⌁</span> Your screen will be sent directly between devices. Video is not stored by ScreenBridge.</p>
      </section>

      <footer>ScreenBridge <span>·</span> Local-first screen sharing</footer>
    </main>
  );
}
