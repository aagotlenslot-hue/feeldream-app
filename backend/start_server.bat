@echo off
REM ============================================================
REM  FeelDream - server dengan AUTO-RESTART
REM  Kalau node crash / mati, skrip ini otomatis menyalakan lagi.
REM  Cara pakai: klik dua kali file ini (biarkan jendelanya terbuka).
REM  Tutup jendelanya kalau ingin mematikan server.
REM ============================================================
:loop
echo [%date% %time%] Server dinyalakan...
node src/index.js
echo.
echo [%date% %time%] Server berhenti. Menyalakan ulang dalam 3 detik...
timeout /t 3 >nul
goto loop
