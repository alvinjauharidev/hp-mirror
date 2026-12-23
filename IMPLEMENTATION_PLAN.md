# SCREENBRIDGE — Implementation Plan

**Status:** Draft  
**Prinsip:** Satu milestone diselesaikan dan diuji sebelum milestone berikutnya dimulai.

## Kondisi awal

Repository belum memiliki source code. File yang tersedia saat rencana ini dibuat:

- `screenbridge.md`
- `techdocs.md`
- `AGENTS.md`
- `PRD.md`
- `TDD.md`

Audit environment menemukan Node.js dan ADB, tetapi belum menemukan JDK, Gradle, Android SDK, emulator, atau perangkat Android yang terhubung.

## M0 — Project Foundation

### Tujuan

Membuat fondasi repository dan memvalidasi toolchain, tanpa mengklaim fitur mirroring.

### Scope

- Konfigurasi root project.
- Scaffold web React/Vite TypeScript strict.
- Scaffold Node.js signaling server TypeScript strict.
- Scaffold shared protocol package/types.
- Scaffold Android Kotlin API 34.
- Health check web/server.
- Kontrak signaling awal.
- Keputusan dan validasi dependency WebRTC Android.
- Dokumentasi environment dan command.

### Non-scope

- Screen capture nyata.
- WebRTC video end-to-end.
- QR scanner.
- Audio.
- TURN.
- UI produksi.

### Acceptance criteria

- [ ] Web development server dapat dijalankan.
- [ ] Signaling server dapat dijalankan dan health check merespons.
- [ ] Shared protocol dapat dikompilasi.
- [ ] Android project dapat dikompilasi dengan clean build.
- [ ] Dependency WebRTC Android sudah dipilih dan dapat di-resolve.
- [ ] Environment setup terdokumentasi.
- [ ] Tidak ada mock stream yang dipresentasikan sebagai screen mirroring.

### Blocker M0 saat ini

- JDK belum tersedia.
- Gradle belum tersedia atau belum ada wrapper.
- Android SDK belum terdeteksi.
- Tidak ada perangkat Android/emulator yang terhubung.
- Strategi WebRTC Android belum dipilih.

## M1 — Signaling dan Pairing

### Tujuan

Menyelesaikan session lifecycle dan pairing aman tanpa media.

### Scope

- Session creation.
- Secure pairing code.
- Expiration dan rate limiting.
- Receiver approval.
- Socket membership validation.
- Shared event schema.
- Disconnect dan cleanup session.

### Acceptance criteria

- Receiver dapat membuat session.
- Sender dapat join dengan code valid.
- Code invalid, expired, atau rate-limited ditolak.
- Hanya sender yang disetujui dapat melanjutkan.
- Session dibersihkan saat disconnect atau expiration.
- Test unit/integration signaling tersedia.

## M2 — WebRTC Negotiation tanpa Screen Capture

### Tujuan

Memvalidasi RTCPeerConnection, SDP, ICE, dan resource cleanup secara terpisah dari MediaProjection.

### Catatan

M2 tidak boleh menggunakan mock sebagai klaim mirroring. Jika test source diperlukan untuk menguji plumbing, source tersebut harus diberi label test-only dan acceptance tetap menyatakan bahwa screen capture belum selesai.

### Acceptance criteria

- Android sender (offerer) mengirim SDP offer dan browser receiver (answerer) mengembalikan SDP answer.
- ICE candidate dapat dipertukarkan dua arah setelah offer dimulai.
- Connection state ditampilkan dengan benar.
- Peer connection dapat ditutup tanpa resource leak yang diketahui.
- Direct LAN connectivity berhasil pada environment uji.
- Wrong-role, unauthorized, cross-session, out-of-order, dan malformed signaling ditolak.
- Jika test-only media source dipakai, hasilnya dilabeli plumbing test dan bukan bukti screen mirroring.

## M3 — Android MediaProjection Capture

### Tujuan

Menghubungkan consent MediaProjection, foreground service, VirtualDisplay, Surface, encoder, dan WebRTC video source.

### Acceptance criteria

- Permission dialog sistem tampil.
- Permission denial tidak memulai capture.
- Foreground service memiliki notification yang benar.
- Capture dapat dimulai setelah consent.
- Capture berhenti ketika user atau sistem mencabut projection.
- Portrait dan landscape ditangani.
- Resource encoder, projection, display, dan service dilepas.

## M4 — End-to-End Browser Mirroring

### Tujuan

Membuktikan video layar Android yang nyata tampil di browser.

### Acceptance criteria

- Android 14 terhubung ke signaling server.
- Receiver membuat session.
- Pairing manual berhasil.
- WebRTC connected.
- Video layar Android aktual tampil di browser.
- Autoplay dan `playsInline` ditangani.
- Disconnect membersihkan kedua sisi.
- Unauthorized pairing ditolak.

## M5 — Reliability dan Network Validation

### Tujuan

Menguji kondisi operasional dan failure handling.

### Scope

- Pergantian Wi-Fi.
- Network interruption.
- VPN.
- Firewall.
- Client isolation.
- Encoder failure.
- Browser close.
- Reconnect behavior.
- Statistik FPS, bitrate, packet loss, RTT, dan dropped frames.

## M6 — QR Pairing dan UI Polish

### Tujuan

Menambahkan QR workflow dan menyelesaikan pengalaman penggunaan setelah jalur teknis terbukti.

### Scope

- QR generation di web.
- QR scanning Android dengan CameraX/ML Kit jika masih diperlukan.
- Responsive desktop UI.
- Device frame presentation.
- Settings dan non-sensitive preferences.
- Diagnostic messaging.

## Aturan transisi milestone

Milestone berikutnya tidak boleh dimulai sebelum:

1. Acceptance criteria milestone aktif terpenuhi.
2. Test yang relevan sudah dijalankan.
3. Blocker dan known limitation dicatat.
4. Hasil aktual dibedakan dari hal yang baru direncanakan.
5. Perubahan dependency dan arsitektur terdokumentasi.

## Format laporan setiap milestone

Setiap laporan harus mencantumkan:

1. File dibuat atau dimodifikasi.
2. Keputusan arsitektur.
3. Dependency yang ditambahkan.
4. Command untuk menjalankan project.
5. Test yang dijalankan.
6. Hasil acceptance criteria.
7. Known limitations.
8. Remaining tasks.
