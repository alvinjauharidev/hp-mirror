# SCREENBRIDGE — Technical Design Document

**Status:** Draft M0 / Architecture baseline  
**Baseline:** Android 14 / API 34  
**Referensi awal:** `techdocs.md`

## 1. Arsitektur

ScreenBridge terdiri dari tiga komponen runtime:

```text
Android sender ── WebSocket signaling ── Node.js server ── WebSocket ── Web receiver
       \_____________________ WebRTC peer-to-peer video _____________________/
```

Backend tidak menerima, memproses, atau menyimpan frame video secara kontinu.

### Android sender

Tanggung jawab:

- Pairing dan koneksi signaling.
- Meminta consent MediaProjection.
- Menjalankan foreground service.
- Membuat capture surface dan encoder.
- Menyediakan video track WebRTC.
- Menangani lifecycle, orientation, disconnect, dan cleanup.

### Web receiver

Tanggung jawab:

- Membuat session.
- Menampilkan pairing code dan status.
- Menyetujui atau menolak pairing.
- Membuat `RTCPeerConnection`.
- Menampilkan remote `MediaStream` pada `HTMLVideoElement`.

### Signaling server

Tanggung jawab:

- Membuat dan menghapus session sementara.
- Memvalidasi pairing.
- Mengikat receiver dan sender.
- Meneruskan SDP dan ICE candidate.
- Mengirim status dan error.
- Membersihkan session yang expired.

## 2. Struktur repository yang direncanakan

```text
android/
  app/
web/
  src/
server/
  src/
shared/
  src/
```

Android package boundary yang direncanakan:

```text
ui/
pairing/
projection/
streaming/
service/
network/
session/
permissions/
data/
```

Backend boundary yang direncanakan:

```text
config/
modules/sessions/
modules/pairing/
modules/signaling/
middleware/
utils/
```

## 3. Media pipeline

Pipeline target:

```text
Display
  → MediaProjection
  → VirtualDisplay
  → Surface
  → MediaCodec / WebRTC-compatible capturer
  → WebRTC video track
  → RTCPeerConnection
  → Browser remote MediaStream
```

Keputusan implementasi detail antara `MediaCodec` dan WebRTC video source belum dikunci. Dependency WebRTC Android harus dipilih dan diuji terlebih dahulu karena API dan packaging berbeda antar distribusi.

## 4. WebRTC

Konfigurasi awal:

- Video only.
- Audio disabled.
- Target 30 FPS.
- Resolusi awal maksimum 1280x720.
- Target bitrate awal sekitar 2 Mbps.
- Prefer hardware-supported H.264 jika kompatibel.
- STUN digunakan untuk membantu ICE.
- TURN ditunda, tetapi kegagalan direct connectivity harus terlihat oleh pengguna.

Browser menggunakan `RTCPeerConnection`, `RTCSessionDescription`, `RTCIceCandidate`, `MediaStream`, dan `HTMLVideoElement`.

## 5. State machine session

```text
WAITING
  → PAIRING_REQUESTED
  → AWAITING_APPROVAL
  → APPROVED
  → NEGOTIATING
  → CONNECTED
  → DISCONNECTED / EXPIRED / FAILED
```

Transisi harus divalidasi di server. Event dari socket yang bukan anggota session atau tidak memiliki authorization yang valid harus ditolak.

## 6. Signaling event baseline

### WebRTC negotiation direction

After pairing approval, the Android sender is the offerer because it owns the
future video source. The browser receiver waits for the Android offer, applies
it as the remote description, creates the answer, and returns that answer. Both
participants trickle ICE candidates after negotiation begins. The server binds
each signaling event to the authenticated socket, session, role, and
participant-scoped authorization token; client-provided identity fields are not
authoritative.

Receiver ke server:

- `session:create`
- `pairing:approve`
- `signaling:offer`
- `signaling:answer`
- `signaling:ice`
- `session:disconnect`

Sender ke server:

- `pairing:join`
- `pairing:request`
- `signaling:offer`
- `signaling:answer`
- `signaling:ice`
- `session:disconnect`

Server ke client:

- `session:created`
- `pairing:requested`
- `pairing:approved`
- `pairing:rejected`
- `signaling:offer`
- `signaling:answer`
- `signaling:ice`
- `session:expired`
- `session:disconnected`
- `connection:failed`

The signaling server must enforce the offer/answer role and sequence: only the
approved sender may send an offer, only the receiver may answer an active offer,
and ICE is relayed only after an offer begins. SDP and ICE size limits must be
consistent with the Socket.IO transport limit. The WebRTC `CONNECTED` state is
observed by each peer; it is not authoritative server state unless an explicit
state event is added.

Schema payload, error code, nonce/token, dan aturan idempotensi harus didefinisikan sebagai shared contract pada M0.

## 7. Android 14 dan permission

Permission minimum yang direncanakan:

- `INTERNET`
- `FOREGROUND_SERVICE`
- `FOREGROUND_SERVICE_MEDIA_PROJECTION`
- `POST_NOTIFICATIONS` jika diwajibkan oleh versi Android target

`CAMERA` hanya ditambahkan jika QR scanning Android benar-benar diimplementasikan.

Capture harus mengikuti urutan consent Android, service startup, projection setup, callback registration, dan cleanup. Authorization MediaProjection tidak boleh digunakan ulang setelah dikonsumsi.

## 8. Keamanan

- Pairing code dibuat dengan secure random.
- Pairing code disimpan sebagai hash jika praktis.
- Pairing memiliki expiration dan rate limit.
- Session hanya menerima participant yang diotorisasi.
- Authorization dibatalkan setelah disconnect.
- Signaling production menggunakan HTTPS/WSS.
- Media dilindungi DTLS-SRTP dari WebRTC.

## 9. Environment dan compatibility gate

Sebelum implementasi Android:

1. JDK harus tersedia.
2. Android SDK API 34 dan build tools harus tersedia.
3. Gradle wrapper harus dapat menjalankan build.
4. Dependency WebRTC Android harus dipilih, dapat di-resolve, dan kompatibel dengan API 34.
5. Perangkat Android 14 atau emulator harus tersedia untuk smoke test.
6. Strategi HTTPS/WSS lokal harus ditentukan.

Hasil audit awal menunjukkan Node.js dan ADB tersedia, tetapi JDK, Gradle, Android SDK, dan perangkat Android belum tersedia.

## 10. Keputusan yang belum dikunci

- Versi JDK, AGP, Gradle, Kotlin, Compose, dan AndroidX.
- Artifact WebRTC Android dan strategi custom capturer.
- Format shared signaling schema.
- Masa berlaku session dan pairing code.
- STUN provider.
- Strategi sertifikat HTTPS lokal.
- Apakah QR scanning masuk M0 atau milestone berikutnya.
