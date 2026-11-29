@echo off
REM ============================================================
REM  FeelDream - Build APK untuk DIBAGIKAN ke orang lain
REM  (bisa dipakai pakai internet/paket data masing-masing,
REM   TIDAK perlu laptop menyala & TIDAK perlu Wi-Fi yang sama)
REM ============================================================
REM  Syarat: backend sudah di-hosting online (lihat CARA_ONLINE.md),
REM  contoh URL: https://feeldream-backend.onrender.com
REM ============================================================
setlocal enabledelayedexpansion

set "SERVER_URL=%~1"
if "%SERVER_URL%"=="" (
  set /p SERVER_URL=Masukkan URL server ONLINE (contoh: https://feeldream-backend.onrender.com): 
)

if "%SERVER_URL%"=="" (
  echo [X] URL server wajib diisi. Lihat CARA_ONLINE.md cara deploy backend ke Render.
  pause
  exit /b 1
)

REM Normalisasi: tambah https:// kalau belum ada skema
echo %SERVER_URL% | findstr /i "http://" >nul
if errorlevel 1 (
  echo %SERVER_URL% | findstr /i "https://" >nul
  if errorlevel 1 set "SERVER_URL=https://%SERVER_URL%"
)
REM Hapus "/" di akhir
if "%SERVER_URL:~-1%"=="/" set "SERVER_URL=%SERVER_URL:~0,-1%"

echo.
echo [1/3] Cek server online %SERVER_URL% ...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest '%SERVER_URL%/health' -UseBasicParsing -TimeoutSec 15; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if errorlevel 1 (
  echo [!] Server belum bisa dijangkau di %SERVER_URL%/health
  echo     Lanjut build tetap? (backend bisa baru dideploy / sleep di Render free)
  choice /c YN /m "Lanjutkan build"
  if errorlevel 2 exit /b 1
) else (
  echo     Server OK.
)

echo [2/3] Build APK release (BASE_URL=%SERVER_URL%) ...
flutter build apk --release --dart-define=BASE_URL=%SERVER_URL%
if errorlevel 1 (
  echo [X] Build gagal.
  pause
  exit /b 1
)

echo [3/3] Selesai!
echo APK siap dibagikan:
echo   build\app\outputs\flutter-apk\app-release.apk
echo.
echo Orang yang menerima APK tinggal install - otomatis nyambung ke
echo %SERVER_URL% lewat internet mereka sendiri (paket data pun bisa).
pause
