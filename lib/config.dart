/// Alamat server FeelDream (backend Node.js di folder `backend/`).
///
/// Ganti lewat perintah run, tanpa edit kode:
///   flutter run --dart-define=BASE_URL=https://domain-anda.com
///
/// Default di bawah dipilih otomatis:
///   - flutter run -d edge / -d chrome (web)  -> http://localhost:3000
///   - flutter run (emulator Android)         -> 10.0.2.2 = localhost laptop
///   - HP asli (USB/Wi-Fi)                    -> pakai `run_ke_hp.bat` atau atur
///     langsung di layar koneksi aplikasi (`http://IP-LAPTOP:3000`).
///
/// APK yang DIBAGIKAN ke orang lain harus dibangun dengan URL server ONLINE
/// (hosting, contoh Render):  build_apk.bat https://feeldream-backend.onrender.com
/// Lihat CARA_ONLINE.md. Dengan server online, tiap HP pakai internet
/// masing-masing — tidak perlu satu Wi-Fi dengan laptop.
library;

const String kBaseUrl = String.fromEnvironment(
  'BASE_URL',
  defaultValue: 'http://10.0.2.2:3000',
);

const bool kHasCustomBaseUrl = bool.hasEnvironment('BASE_URL');

String getDefaultBaseUrl({required bool isWeb}) {
  if (kHasCustomBaseUrl) return kBaseUrl;
  return isWeb ? 'http://localhost:3000' : kBaseUrl;
}

const String kAppTitle = 'FeelDream';
