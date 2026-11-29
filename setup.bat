@echo off
REM Jalankan SEKALI dari dalam folder feeldream_flutter:  setup.bat
REM Membuat folder android/ ios/ dll (seperti "flutter create"), lalu memasang manifest.

where flutter >nul 2>nul
if errorlevel 1 (
  echo Flutter belum terpasang / belum masuk PATH.
  exit /b 1
)

call flutter create --org com.feeldream --project-name feeldream_app --platforms android,ios .
if errorlevel 1 exit /b 1

copy /Y android_patch\AndroidManifest.xml android\app\src\main\AndroidManifest.xml
call flutter pub get

echo.
echo Selesai. Jalankan backend dulu (lihat README), lalu:  flutter run
