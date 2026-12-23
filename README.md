# hp-mirror (ScreenBridge)

**hp-mirror** is a local-first Android screen mirroring application that streams your Android display directly to a desktop web browser over peer-to-peer **WebRTC**—without root, without permanent screen recording, and without media relay through a backend server.

## Architecture

```text
Android Sender (Kotlin + MediaProjection + WebRTC)
        │                                  │
        │ Socket.IO Signaling              │ Peer-to-Peer Video (DTLS-SRTP)
        ▼                                  ▼
Signaling Server (Node.js) ◄────► Web Receiver (React + Vite + TypeScript)
```

| Package | Path | Description |
| --- | --- | --- |
| **Shared** | [`shared/`](shared) | Shared TypeScript protocol contracts and signaling event types (`@screenbridge/shared`) |
| **Signaling Server** | [`server/`](server) | Node.js + Socket.IO server for temporary sessions, pairing approval, and SDP/ICE relay |
| **Web Receiver** | [`web/`](web) | React + Vite + TypeScript browser receiver with QR code / 6-digit pairing and studio controls |
| **Android Sender** | [`android/`](android) | Native Kotlin Android app (minSdk 26, targetSdk 34) with MediaProjection foreground service, WebRTC, and CameraX/ML Kit QR scanner |

## Features

- **Direct WebRTC Video**: Streams real Android screen capture (`MediaProjection` + `VirtualDisplay`) directly to the browser.
- **QR Code & Manual Pairing**: Scan the QR code generated on the web receiver using the Android app's built-in CameraX + ML Kit scanner, or enter the 6-digit pairing code manually.
- **Explicit Approval Flow**: Desktop receiver must approve incoming pairing requests before screen capture begins.
- **Android 14 Ready**: Uses `FOREGROUND_SERVICE_MEDIA_PROJECTION`, `POST_NOTIFICATIONS`, and deterministic resource cleanup on disconnect.
- **Web Studio Controls**: Screenshot capture, portrait/landscape frame toggle, fit/fill screen, backdrop modes, and fullscreen.

## Prerequisites

- **Node.js** (v18+ / v20+ recommended) and **npm**
- **JDK 17** and **Android SDK (API 34)** for building the Android app
- **ADB** (Android Debug Bridge) if installing via USB

## Quick Start

### 1. Clone the repository

```bash
git clone https://github.com/alvinjauharidev/hp-mirror.git
cd hp-mirror
```

### 2. Install & build `shared`

```bash
npm install --prefix shared
npm run build --prefix shared
```

### 3. Start the signaling server

```bash
npm install --prefix server
PORT=3002 npm run dev --prefix server
```

> Default port is `3001` (configurable via `PORT` and `CORS_ORIGIN`). Verify with `GET http://localhost:3002/health`.

### 4. Start the web receiver

```bash
npm install --prefix web
VITE_SIGNALING_URL=http://localhost:3002 npm run dev --prefix web
```

Open `http://localhost:5173/` in your desktop browser and click **Create Session**.

### 5. Build & install the Android app

From `android/`:

```bash
cd android
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT="$ANDROID_HOME"

./gradlew --no-daemon assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

If testing over USB with a local signaling server on port `3002`:

```bash
adb reverse tcp:3002 tcp:3002
```

## Pairing & Mirroring

1. Open the web receiver (`http://localhost:5173/`) and click **Create Session**.
2. Open **ScreenBridge** on your Android device and ensure signaling shows **Connected**.
3. Tap **Scan QR Code** and point the camera at the QR code on your desktop (or switch to the **Pairing Code** tab on web and enter the 6-digit code manually).
4. Approve the pairing request on the web receiver.
5. Accept the Android system **MediaProjection** consent dialog to start mirroring.

## Documentation

- [`PRD.md`](PRD.md) — Product requirements and scope
- [`TDD.md`](TDD.md) — Architecture and technical design
- [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) — Milestones and acceptance criteria
