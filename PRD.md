# SCREENBRIDGE — Product Requirements Document

**Status:** Draft M0  
**Target utama:** Android 14 / API 34 dan browser desktop di Linux  
**Model penggunaan:** Local-first, satu Android sender ke satu browser receiver

## 1. Ringkasan produk

ScreenBridge memungkinkan pengguna menampilkan layar perangkat Android secara langsung di browser desktop melalui jaringan lokal. Browser berfungsi sebagai receiver dan Android berfungsi sebagai sender. Backend hanya menangani pembuatan session, pairing, dan signaling WebRTC; backend tidak menyimpan atau merelay frame video secara terus-menerus.

## 2. Masalah yang diselesaikan

Pengguna membutuhkan cara sederhana untuk melihat layar Android di desktop tanpa root, tanpa USB debugging, tanpa aplikasi desktop khusus, dan tanpa menyimpan rekaman layar permanen.

## 3. Sasaran MVP

MVP harus mampu:

1. Menjalankan signaling server.
2. Membuka receiver web di browser desktop.
3. Membuat session sementara dengan pairing code.
4. Menghubungkan Android melalui pairing manual; QR dapat menyusul setelah jalur dasar stabil.
5. Meminta izin screen capture melalui dialog sistem Android.
6. Menjalankan MediaProjection di foreground service.
7. Mengirim video layar aktual melalui WebRTC.
8. Menampilkan video aktual di browser.
9. Mendukung orientasi portrait dan landscape.
10. Menghentikan stream dan membersihkan resource saat disconnect atau capture dicabut.
11. Menolak pairing yang tidak sah atau session yang sudah kedaluwarsa.

## 4. Non-goals MVP

Fitur berikut tidak menjadi prasyarat M0 dan dapat ditambahkan setelah pipeline inti stabil:

- TURN relay.
- Multi-device mirroring.
- Audio capture.
- Screen recording permanen.
- Remote control Android.
- Sinkronisasi internet lintas jaringan yang kompleks.
- Device history yang sensitif.
- QR scanner Android.
- UI polish tingkat produksi.

## 5. Pengguna dan alur utama

### Receiver desktop

1. Pengguna membuka web receiver.
2. Receiver meminta session baru ke backend.
3. Browser menampilkan pairing code dan status menunggu.
4. Pengguna menyetujui pairing ketika Android meminta bergabung.
5. Browser menerima negotiated WebRTC video track.
6. Browser menampilkan layar Android di area video.

### Android sender

1. Pengguna memasukkan pairing code.
2. Android mengirim pairing request.
3. Setelah receiver menyetujui, Android meminta izin MediaProjection melalui sistem.
4. Android memulai foreground service dan capture pipeline.
5. Android mengirim video melalui WebRTC.
6. Pengguna dapat menghentikan mirroring dan semua resource dilepas.

## 6. Persyaratan fungsional

### Session dan pairing

- Session memiliki ID acak, pairing code enam digit, status, waktu dibuat, dan waktu kedaluwarsa.
- Pairing code dibuat menggunakan generator acak kriptografis.
- Pairing code memiliki rate limit dan tidak dianggap sebagai kredensial permanen.
- Hanya satu sender yang dapat disetujui untuk satu session MVP.
- Session dan authorization token dibatalkan setelah disconnect atau expiration.

### Screen capture

- Permission diminta melalui MediaProjection consent flow resmi Android.
- Capture berjalan hanya setelah consent diberikan.
- Capture memakai foreground service dengan tipe `mediaProjection`.
- Callback MediaProjection menangani penghentian capture dari sistem.

### Video

- Target awal maksimal 1280x720 dan 30 FPS.
- Audio dinonaktifkan pada MVP.
- Aspect ratio dipertahankan.
- Browser menampilkan track WebRTC aktual, bukan placeholder atau mock stream.

### Error handling

Sistem harus menangani setidaknya permission ditolak, capture dihentikan, service mati, pairing expired, unauthorized join, signaling disconnect, ICE failure, browser ditutup, pergantian Wi-Fi, encoder gagal, dan autoplay browser diblokir.

## 7. Persyaratan non-fungsional

- TypeScript strict mode.
- Session state eksplisit.
- Cleanup WebRTC dan Android resource yang deterministik.
- Tidak memerlukan root atau USB debugging.
- Tidak meminta permission Android yang tidak diperlukan.
- Media terenkripsi oleh DTLS-SRTP melalui WebRTC.
- Backend tidak menyimpan video frame.
- Development setup harus terdokumentasi dan reproducible.

## 8. Batasan dan risiko yang diketahui

- Direct WebRTC dapat gagal karena client isolation, VPN, firewall, atau konfigurasi hotspot.
- TURN belum termasuk MVP awal.
- HTTPS/WSS lokal membutuhkan strategi sertifikat dan endpoint yang belum ditetapkan.
- Environment saat dokumen ini dibuat belum memiliki JDK, Gradle, Android SDK, atau perangkat Android yang terhubung.

## 9. Definition of Done teknis

MVP teknis hanya boleh dinyatakan selesai jika Android 14 berhasil mengirim video layar aktual dan browser berhasil menampilkannya, disertai pengujian disconnect, cleanup, pairing unauthorized, portrait, dan landscape.
