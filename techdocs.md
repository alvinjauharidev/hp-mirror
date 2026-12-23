# TECHNICAL DESIGN DOCUMENT (TDD)
## Browser-Based Android Screen Mirroring

**Version:** 1.0  
**Status:** Initial Architecture  
**Baseline:** Android 14 / API 34

---

## 1. Technical Overview

The system uses a hybrid client architecture:

- Android Native Application: Screen capture and video sender.
- Web Application: Video receiver and user interface.
- Backend: Signaling and temporary session management.
- WebRTC: Real-time peer-to-peer video transport.

The backend is not responsible for continuously processing or storing video frames.

### 1.1 Architecture Principles

1. Separate signaling and media transport.
2. Keep Android sender lightweight.
3. Use native Android APIs for screen capture.
4. Use browser-native WebRTC APIs for receiving video.
5. Avoid unnecessary dependencies.
6. Keep temporary sessions stateless where practical.
7. Treat permission handling as an explicit application lifecycle.

---

## 2. Technology Stack

| Component | Technology |
|---|---|
| Android | Kotlin |
| Android UI | Jetpack Compose |
| Android Capture | MediaProjection |
| Android Encoding | MediaCodec |
| Android Background Execution | Foreground Service |
| Web Frontend | React + Vite |
| Language | TypeScript |
| Styling | Tailwind CSS |
| Animation | Framer Motion |
| WebRTC Android | Google WebRTC native library |
| WebRTC Browser | Native RTCPeerConnection |
| Backend | Node.js + Express |
| Signaling | Socket.IO |
| Session Storage | In-memory session store initially |
| Browser Preferences | LocalStorage |
| QR Generation | qrcode |
| QR Scanning | Android CameraX + ML Kit Barcode Scanning |

Dependency versions must be selected and verified against the actual build environment before implementation.

---

## 3. High-Level System Architecture

### 3.1 Components

**A. Android Sender**

Responsibilities:
- Register device.
- Join pairing session.
- Obtain user authorization.
- Start MediaProjection.
- Capture screen.
- Encode video.
- Establish WebRTC peer connection.
- Transmit video.
- Handle disconnection.

**B. Web Receiver**

Responsibilities:
- Create temporary session.
- Generate QR Code.
- Generate pairing code.
- Receive pairing request.
- Establish WebRTC connection.
- Render incoming video.
- Manage UI states.
- Disconnect session.

**C. Signaling Backend**

Responsibilities:
- Create temporary sessions.
- Validate pairing codes.
- Authenticate session participants.
- Exchange SDP offers and answers.
- Exchange ICE candidates.
- Notify session status.
- Expire and clean up sessions.

**D. WebRTC**

Responsibilities:
- Establish peer-to-peer connection.
- Negotiate video tracks.
- Transport encrypted video.
- Monitor network quality.
- Adapt media transmission.

---

## 4. Connection Architecture

### 4.1 Signaling

Both clients connect to the same signaling server over WebSocket.

Signaling sequence:

1. Receiver creates a session.
2. Backend returns session identifier and pairing code.
3. Android joins using pairing code.
4. Backend validates the session.
5. Receiver approves pairing.
6. Receiver and sender exchange SDP.
7. Both exchange ICE candidates.
8. WebRTC establishes the connection.

### 4.2 Media Transport

Video is sent through a WebRTC peer connection.

Preferred path:
- Direct local network connection.
- No continuous video relay through backend.

For the MVP:
- Use STUN-assisted ICE negotiation where necessary.
- Test direct host and server-reflexive candidates.
- Do not deploy TURN initially.
- Report when direct connectivity cannot be established.

Important limitation:

Local Wi-Fi does not guarantee direct connectivity. Router client isolation, firewall rules, VPNs, and network policies can prevent devices from communicating.

TURN relay can be introduced in a later phase.

---

## 5. Android Implementation

### 5.1 Application Modules

Suggested package structure:

app/
- ui/
- pairing/
- projection/
- streaming/
- service/
- network/
- session/
- permissions/
- data/

### 5.2 MediaProjection

Use Android MediaProjection API.

Implementation requirements:

- Request capture permission through the system consent flow.
- Receive the MediaProjection result.
- Initialize the capture pipeline only after approval.
- Register MediaProjection.Callback.
- Handle onStop().
- Release resources when the session ends.

Android 14 requirements:

- Declare the appropriate foreground service permission.
- Declare foregroundServiceType="mediaProjection".
- Request FOREGROUND_SERVICE and FOREGROUND_SERVICE_MEDIA_PROJECTION as applicable.
- Start the foreground service in accordance with Android 14 restrictions.
- Obtain user consent before starting the capture session.
- Follow the required MediaProjection lifecycle.
- Do not reuse a previously consumed projection authorization for another session.

The implementation must follow Android's current API 34 MediaProjection and foreground service rules.

### 5.3 Screen Capture Pipeline

Proposed pipeline:

Display
→ VirtualDisplay
→ Surface
→ MediaCodec Encoder
→ WebRTC Video Source
→ RTCPeerConnection
→ Remote Browser

The implementation should avoid unnecessary frame copying.

Use hardware encoding when supported, with a safe fallback where necessary.

### 5.4 Foreground Service

The streaming service must:

- Run only while mirroring is active.
- Display a persistent notification.
- Provide a stop action.
- Stop immediately when capture is revoked.
- Release MediaProjection and encoder resources.
- Handle service termination safely.

Do not attempt to hide the foreground service notification.

### 5.5 Permissions

Required or conditionally required:

INTERNET:
- Network communication.

FOREGROUND_SERVICE:
- Foreground service execution.

FOREGROUND_SERVICE_MEDIA_PROJECTION:
- MediaProjection foreground service type.

POST_NOTIFICATIONS:
- Notification permission where required by Android version.

CAMERA:
- Only if QR scanning is performed inside the Android application.

The application must not request location, Bluetooth, contacts, microphone, or storage permissions unless a future feature genuinely requires them.

---

## 6. WebRTC Configuration

### 6.1 Video Parameters

Initial target:

- Frame rate: 30 FPS.
- Quality: Adaptive.
- Audio: Disabled.
- Video orientation: Automatic.
- Codec: Prefer hardware-supported H.264 where compatible.
- Resolution: Based on device display and network conditions.

Suggested initial encoder limits:

- Initial capture resolution: 1280x720 maximum.
- Maximum target frame rate: 30 FPS.
- Initial bitrate target: 2 Mbps.
- Adaptive bitrate: Adjust according to network feedback.

These are starting configuration values, not fixed quality guarantees.

The system should preserve the original aspect ratio and avoid upscaling beyond the captured display resolution.

### 6.2 Adaptive Quality

Adaptation should consider:

- Available outbound bitrate.
- Packet loss.
- Round-trip time.
- Frames dropped.
- Encoder performance.
- Receiver statistics.

When network conditions deteriorate:
1. Reduce bitrate.
2. Reduce resolution when necessary.
3. Maintain a stable stream.
4. Recover quality gradually.

### 6.3 Browser Receiver

Use:

- RTCPeerConnection.
- RTCSessionDescription.
- RTCIceCandidate.
- MediaStream.
- HTMLVideoElement.

Video rendering requirements:

- autoplay.
- playsInline.
- muted where appropriate.
- object-fit: contain.
- Dynamic aspect ratio.
- Proper video track cleanup.

The website must not attempt to capture the laptop's display.

---

## 7. Pairing Protocol

### 7.1 Session Creation

Receiver requests a new temporary session.

Backend generates:

- Random session ID.
- Cryptographically secure six-digit pairing code.
- Expiration timestamp.
- Session status.
- One-time authorization challenge.

Pairing codes must have rate limits and must never be treated as sufficient long-term authentication.

### 7.2 Pairing Lifecycle

WAITING
→ PAIRING_REQUESTED
→ AWAITING_APPROVAL
→ APPROVED
→ NEGOTIATING
→ CONNECTED
→ DISCONNECTED / EXPIRED

### 7.3 Pairing Security

- Use secure random generation.
- Enforce code expiration.
- Enforce rate limits.
- Bind the sender to the approved session.
- Reject additional unauthorized participants.
- Invalidate authorization after disconnect.
- Use HTTPS/WSS.
- Use DTLS-SRTP through WebRTC for media encryption.

---

## 8. Backend Design

### 8.1 Suggested Directory Structure

server/
- src/
  - config/
  - modules/
    - sessions/
    - pairing/
    - signaling/
  - middleware/
  - utils/
  - index.ts

### 8.2 Session Model

Example logical model:

Session:
- sessionId
- pairingCodeHash
- status
- createdAt
- expiresAt
- receiverSocketId
- senderSocketId
- approved
- metadata

The pairing code should be stored as a secure hash where practical.

Session data is temporary and must be deleted after expiration or completed cleanup.

### 8.3 Signaling Events

Receiver to Server:

- session:create
- pairing:approve
- signaling:offer
- signaling:answer
- signaling:ice
- session:disconnect

Sender to Server:

- pairing:join
- pairing:request
- signaling:offer
- signaling:answer
- signaling:ice
- session:disconnect

Server to Clients:

- session:created
- pairing:requested
- pairing:approved
- pairing:rejected
- signaling:offer
- signaling:answer
- signaling:ice
- session:expired
- session:disconnected
- connection:failed

All events must validate session membership and authorization.

---

## 9. Web Application Structure

Suggested structure:

web/
- src/
  - components/
    - layout/
    - pairing/
    - mirroring/
    - devices/
    - common/
  - pages/
    - Dashboard/
    - Pairing/
    - Workspace/
    - Settings/
  - hooks/
  - services/
    - signaling/
    - webrtc/
  - store/
  - types/
  - utils/

### 9.1 Main UI States

Dashboard:
- No active session.
- Waiting for device.
- Pairing request received.
- Device connected.

Mirroring workspace:
- Connecting.
- Streaming.
- Reconnecting.
- Disconnected.
- Failed.

### 9.2 Smartphone Mockup

The mockup must be a presentation container only.

The actual video stream must be rendered inside its screen area.

The device frame should adapt to:
- Portrait.
- Landscape.
- Different device aspect ratios.

Do not hardcode one smartphone resolution.

---

## 10. Storage Strategy

### Browser LocalStorage

Store:
- Theme.
- UI preferences.
- Preferred quality.
- Non-sensitive device history.

### Backend In-Memory Store

Store:
- Active sessions.
- Pairing state.
- Temporary authorization.
- Socket associations.

### Android Local Storage

Store:
- Display name.
- Application preferences.
- Non-sensitive configuration.

Do not store:
- Screen recordings.
- Permanent session secrets.
- Unnecessary personal data.

---

## 11. Error Handling

Required scenarios:

1. User denies screen capture permission.
2. User stops capture through Android system UI.
3. Android service is terminated.
4. Pairing code expires.
5. Another device tries to join.
6. WebSocket disconnects.
7. ICE connection fails.
8. Browser closes.
9. Wi-Fi changes.
10. Video encoder initialization fails.
11. Browser autoplay is blocked.

Every failure should result in a clear user-facing status and proper resource cleanup.

---

## 12. Testing Strategy

### Android Tests

- Android 14 MediaProjection.
- Permission denied.
- Permission approved.
- Screen rotation.
- Foreground service lifecycle.
- Capture termination.
- Encoder initialization.
- Service cleanup.

### Web Tests

- Session creation.
- QR generation.
- Pairing code validation.
- Device approval.
- WebRTC negotiation.
- Video rendering.
- Disconnect handling.

### Network Tests

- Same Wi-Fi.
- Different Wi-Fi access points on the same LAN.
- Client isolation enabled.
- VPN enabled.
- Firewall restrictions.
- Weak network.
- Network interruption.

### Performance Tests

- 30 FPS target.
- Adaptive bitrate.
- CPU utilization.
- Memory utilization.
- Video latency.
- Frame drops.
- Battery consumption.

---

## 13. Deployment

### Initial Development

- Android APK built locally.
- Web frontend served over HTTPS.
- Signaling backend deployed to an accessible server.
- WebRTC media exchanged directly over LAN when possible.

Important:

A website accessed over HTTPS requires the Android application to communicate with a compatible secure signaling endpoint. Local media transport does not eliminate the need for an accessible signaling server.

### Future Production

Potential additions:
- TURN infrastructure.
- Persistent session storage.
- Better diagnostics.
- Internet-based connectivity.
- Additional Android compatibility.

---

## 14. Definition of Technical Completion

The technical MVP is complete when:

1. Android 14 sender connects to the signaling server.
2. Website creates and displays a pairing session.
3. QR and manual pairing work.
4. Android system consent is respected.
5. MediaProjection captures the display.
6. WebRTC establishes a connection.
7. Browser receives actual video.
8. Portrait and landscape work.
9. Target 30 FPS is validated.
10. Disconnect releases all resources.
11. Temporary session data is cleaned up.
12. Unauthorized pairing attempts are rejected.

---

## 15. Architecture Constraints

The following constraints must be respected throughout development:

- No bypassing Android system permission dialogs.
- No root requirement.
- No USB debugging requirement.
- No desktop application requirement.
- No unnecessary Android permissions.
- No permanent screen recording.
- No unnecessary backend media relay.
- No uncontrolled scope expansion.
- No replacement of working architecture without technical justification.
