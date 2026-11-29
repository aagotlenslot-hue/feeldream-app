#!/usr/bin/env bash
# Jalankan SEKALI dari dalam folder feeldream_flutter:  bash setup.sh
set -e
command -v flutter >/dev/null || { echo "Flutter belum terpasang / belum masuk PATH."; exit 1; }
flutter create --org com.feeldream --project-name feeldream_app --platforms android,ios .
cp android_patch/AndroidManifest.xml android/app/src/main/AndroidManifest.xml
flutter pub get
echo "Selesai. Jalankan backend dulu (lihat README), lalu: flutter run"
