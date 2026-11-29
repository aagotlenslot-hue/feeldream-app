# Cara Membuat APK FeelDream Bisa Dipakai Orang Lain (Internet Sendiri)

## Masalah lama
APK lama menunjuk ke `http://IP-LAPTOP:3000` — server ada di laptopmu.
Akibatnya: HP harus satu Wi-Fi dengan laptop, laptop harus nyala, dan
paket data seluler tidak bisa menjangkau IP lokal. Itu sebabnya "harus
IP laptop + Wi-Fi yang sama".

## Solusi
Backend (folder `backend/`) di-hosting **online** supaya semua HP
mengakses 1 alamat yang sama lewat internet masing-masing
(paket data / Wi-Fi apa pun). Render free tier sudah didukung
proyek ini (`backend/render.yaml`, `backend/Dockerfile`).

## Langkah 1 — Deploy backend ke Render (gratis)

1. Push folder `feeldream_flutter` ke GitHub (repo publik/privat).
2. Buka https://dashboard.render.com → **New → Web Service** →
   hubungkan repo GitHub.
3. Render otomatis membaca `backend/render.yaml`, tapi kalau manual:
   - Root Directory: `backend`
   - Build Command: `npm install`
   - Start Command: `node src/index.js`
4. Isi Environment Variables:
   - `JWT_SECRET` → string acak panjang (Render bisa generate)
   - `FONNTE_TOKEN` → token Fonnte untuk OTP WhatsApp
   - `OWNER_CONTACT`, `OWNER_PHONE`, `OWNER_INITIAL_PASSWORD`
   - `DANA_NUMBER`, `DANA_OWNER_NAME`
   - `PREMIUM_PRICE=5000`, `PREMIUM_DURATION_DAYS=60`
5. Deploy → dapat URL, contoh: `https://feeldream-backend.onrender.com`
6. Cek: buka `https://feeldream-backend.onrender.com/health` di browser.
   Harus muncul `{"ok":true,...}`.

> Catatan Render free: server "tidur" setelah ~15 menit tidak dipakai,
> request pertama lambat 30–60 detik. APK sudah punya auto-retry,
> jadi user cukup tunggu sebentar saat buka pertama kali.

## Langkah 2 — Build APK yang menunjuk ke server online

Dari folder `feeldream_flutter`, jalankan:

```bat
build_apk.bat https://feeldream-backend.onrender.com
```

(bisa juga tanpa argumen — akan ditanya URL-nya)

APK jadi di: `build\app\outputs\flutter-apk\app-release.apk`

## Langkah 3 — Bagikan

Kirim `app-release.apk` (WhatsApp/Drive/mana saja). Penerima tinggal
install → aplikasi otomatis nyambung ke server online → **jalan pakai
internet/paket data mereka sendiri**, tidak butuh laptop sama sekali.

Data (user, pembayaran, template) tersimpan di server Render, jadi
semua orang terhubung ke data yang sama.

## Uji cepat sebelum membagikan

1. Nyalakan **mode pesawat** di HP → nyala pakai **paket data** saja.
2. Buka APK → harus bisa login/register.
3. Kalau gagal, cek `https://<url-render>/health` dari browser HP.

## Kalau mau tetap mode laptop (development)

Skrip lama `run_ke_hp.bat` tetap bisa dipakai untuk pengembangan
(HP & laptop satu Wi-Fi), tapi itu bukan untuk APK yang dibagikan.
