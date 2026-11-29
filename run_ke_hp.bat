@echo off
REM ============================================================
REM  FeelDream - run langsung ke HP asli (USB debugging aktif)
REM  Cara pakai: run_ke_hp.bat  (dari folder feeldream_flutter)
REM  Skrip ini otomatis mengambil IP Wi-Fi laptop dan memberi-
REM  tahukan alamat server ke aplikasi.
REM ============================================================
setlocal enabledelayedexpansion

REM 1) Ambil IP Wi-Fi / hotspot laptop (IPv4) lewat ipconfig
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$out = ipconfig; $inWifi = $false; $ip = ''; foreach ($line in $out) { if ($line -match 'Wireless LAN adapter Wi-Fi|Wireless LAN adapter WLAN') { $inWifi = $true } elseif ($line -match '^\S') { $inWifi = $false }; if ($inWifi -and $line -match 'IPv4[^:]*:\s*([0-9.]+)') { $ip = $matches[1]; break } }; if (-not $ip) { foreach ($line in $out) { if ($line -match 'IPv4[^:]*:\s*([0-9.]+)' -and $matches[1] -notlike '127.*' -and $matches[1] -notlike '169.254.*') { $ip = $matches[1]; break } } }; Write-Output $ip"`) do set IP=%%i

if "%IP%"=="" (
  echo [X] IP laptop tidak ditemukan. Pastikan Wi-Fi atau Hotspot aktif lalu coba lagi.
  pause
  exit /b 1
)
echo [1/3] IP laptop: %IP%

REM 2) Pastikan backend berjalan
powershell -NoProfile -Command "try { Invoke-WebRequest http://localhost:3000/health -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if errorlevel 1 (
  echo [2/3] Backend belum jalan - memulai...
  start "FeelDream Backend" /D "%~dp0backend" cmd /c "npm start"
  timeout /t 3 >nul
) else (
  echo [2/3] Backend sudah berjalan di port 3000.
)

REM 3) Run ke HP dengan BASE_URL ke laptop
echo [3/3] Menjalankan aplikasi ke HP dengan server http://%IP%:3000 ...
flutter run --dart-define=BASE_URL=http://%IP%:3000
pause
