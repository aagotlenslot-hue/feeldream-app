# FeelDream — Project Flutter

Struktur sekarang:

```
feeldream_flutter/
  pubspec.yaml, lib/, test/   -> project Flutter (WebView + upload + link luar)
  android_patch/              -> AndroidManifest (INTERNET, queries) dipasang oleh setup
  setup.bat / setup.sh        -> sekali jalan: membuat android/ & ios/ (flutter create)
  backend/                    -> server Node.js + index.html (kode lama Anda)
```

Aplikasi Flutter ini membungkus web FeelDream. Frontend memakai API relatif
(`const API = ''`), jadi halaman HARUS dimuat dari server — backend tetap wajib jalan.

## Langkah (Windows / cmd)

```cmd
cd feeldream_flutter
setup.bat

:: terminal 1 - backend
cd backend
npm install
copy .env.example .env     (isi JWT_SECRET, FONNTE_TOKEN, dst.)
npm start

:: terminal 2 - aplikasi
flutter run                                   (emulator Android)
flutter run --dart-define=BASE_URL=http://192.168.1.10:3000    (HP asli, 1 WiFi)
flutter run --dart-define=BASE_URL=https://domain-anda.com     (server online)

:: build APK
flutter build apk --release --dart-define=BASE_URL=https://domain-anda.com
```

## Catatan
- Untuk rilis, pakai HTTPS dan hapus `usesCleartextTraffic` di AndroidManifest.
  `navigator.clipboard` (salin nominal DANA) juga hanya jalan di HTTPS/localhost.
- Upload bukti transfer memakai file picker Android (sudah disambungkan).
- Link WhatsApp/DANA dibuka di aplikasinya masing-masing.
