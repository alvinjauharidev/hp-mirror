# SCREENBRIDGE — Panduan Agent dan Kontributor

## Tujuan

ScreenBridge adalah aplikasi local-first untuk menampilkan layar Android di browser desktop melalui WebRTC.

Arsitektur utama:

1. Android native sender menggunakan Kotlin.
2. React web receiver menggunakan TypeScript.
3. Backend signaling menggunakan Node.js dan Socket.IO.
4. Media video dikirim langsung melalui WebRTC peer-to-peer.

## Aturan kerja

1. Baca `PRD.md`, `TDD.md`, dan `IMPLEMENTATION_PLAN.md` sebelum mengubah kode.
2. Inspect seluruh repository sebelum membuat atau mengubah file.
3. Implementasikan satu milestone pada satu waktu.
4. Jangan membuat fitur di luar milestone aktif tanpa persetujuan.
5. Jangan mengganti arsitektur tanpa alasan teknis yang terdokumentasi.
6. Jangan menggunakan mock stream sebagai pengganti screen capture Android yang nyata.
7. Jangan menyatakan mirroring berhasil sebelum video nyata dari Android tampil di browser.
8. Jangan melewati dialog permission Android.
9. Patuhi aturan MediaProjection dan foreground service Android 14.
10. Pertahankan pemisahan tanggung jawab Android sender, web receiver, dan signaling server.
11. Hindari dependency yang tidak diperlukan.
12. Gunakan TypeScript strict mode untuk web, server, dan shared package.

## Prioritas teknis

Urutan prioritas proyek:

1. Pipeline Android MediaProjection ke browser melalui WebRTC.
2. Signaling dan lifecycle session yang benar.
3. Error handling, cleanup resource, dan keamanan pairing.
4. Validasi Android 14 dan jaringan lokal.
5. UI dan visual polish.

## Aturan perubahan

- Jangan menghapus atau menimpa file yang sudah ada tanpa alasan yang jelas.
- Dokumentasikan keputusan arsitektur yang berdampak pada kompatibilitas.
- Setiap milestone harus mencantumkan file yang diubah, dependency, command, test, acceptance criteria, limitasi, dan pekerjaan tersisa.
- Jika environment belum mendukung validasi tertentu, nyatakan sebagai blocker; jangan menggantinya dengan klaim sukses.

## Dokumen acuan

- `PRD.md` — kebutuhan produk dan batas scope.
- `TDD.md` — arsitektur dan keputusan teknis.
- `IMPLEMENTATION_PLAN.md` — urutan milestone dan acceptance criteria.
- `techdocs.md` — dokumen desain teknis awal yang menjadi referensi historis.
- `screenbridge.md` — instruksi implementasi master.
