#!/usr/bin/env bash
# Biyo-Asistan APK derleme (Gradle gerekmez).
#   bash android/derle.sh            gerçek uygulama (.env içindeki Claude anahtarı APK'ya girer)
#   bash android/derle.sh --deneme   Claude'a gitmeyen deneme sürümü
# Kitaplar ya da arayüz değişince yeniden çalıştırıp çıkan APK'yı tabletlere kurmak yeterli.
# Gerekenler: Android SDK (build-tools 35, platform 35) ve bir JDK (Android Studio'nun jbr klasörü yeter).
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-35/android.jar"
JDK="${JAVA_HOME:-/c/Program Files/Android/Android Studio/jbr}"
export JAVA_HOME="$JDK"
OUT=build
CIKTI=../Biyo-Asistan.apk
[ -n "${HAFIF:-}" ] && CIKTI=build-hafif.apk
ANAHTAR=imza.keystore     # APK imzası; güncellemelerin kurulabilmesi için aynı dosya kullanılmalı (git'e girmez)

rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/sinif" "$OUT/dex"

# 1) veri paketi (kitap metinleri, sayfa görüntüleri, arayüz) ve motor (arama + Claude çağrısı)
../.venv/Scripts/python ../scripts/paket.py "$@"
[ -d motor/node_modules ] || (cd motor && npm install --no-audit --no-fund)
(cd motor && npx esbuild motor.js --bundle --minify --format=iife --target=chrome90 --outfile=../assets/www/motor.js --log-level=warning)

"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/ham.apk" -I "$JAR" --manifest AndroidManifest.xml --java "$OUT/gen" "$OUT/res.zip"

"$JDK/bin/javac" -encoding UTF-8 --release 11 -Xlint:-options -classpath "$JAR" -d "$OUT/sinif" \
    $(find src "$OUT/gen" -name "*.java")
"$BT/d8.bat" --release --min-api 24 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/sinif" -name "*.class")

(cd "$OUT/dex" && "$JDK/bin/jar" uf ../ham.apk classes.dex)
# assets: aapt2 Windows'ta yolları ters bölüyle yazdığı için jar ile eklenir (görüntüler sıkıştırılmadan)
"$JDK/bin/jar" uf "$OUT/ham.apk" $(find assets/www -maxdepth 1 -type f) assets/www/veri
# HAFIF=1: sayfa görüntüleri eklenmez (birkaç MB'lık paket; yalnızca emülatörde arayüz denemek için)
[ -n "${HAFIF:-}" ] || "$JDK/bin/jar" uf0 "$OUT/ham.apk" assets/www/media
"$BT/zipalign" -f 4 "$OUT/ham.apk" "$OUT/hizali.apk"

if [ ! -f "$ANAHTAR" ]; then
  "$JDK/bin/keytool" -genkeypair -keystore "$ANAHTAR" -storepass biyoasistan -keypass biyoasistan \
      -alias biyo -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Biyo-Asistan"
fi
"$BT/apksigner.bat" sign --ks "$ANAHTAR" --ks-pass pass:biyoasistan --key-pass pass:biyoasistan \
    --out "$CIKTI" "$OUT/hizali.apk"
"$BT/apksigner.bat" verify --print-certs "$CIKTI" | head -2
rm -f "$CIKTI.idsig"
ls -l "$CIKTI"
