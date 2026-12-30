#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?Android SDK required}}"
BT="$SDK/build-tools/36.0.0"
JAVA="${JAVA_HOME:?JDK required}/bin"
OUT="${1:-android-out}"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"; WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
export PATH="$JAVA:$PATH"
mkdir -p "$WORK/classes" "$WORK/dex" "$WORK/test"
"$JAVA/javac" -d "$WORK/test" android/src/de/niknight1403/speziell/OriginPolicy.java android/src/de/niknight1403/speziell/FileSelectionPolicy.java android/tests/de/niknight1403/speziell/OriginPolicyTest.java android/tests/de/niknight1403/speziell/FileSelectionPolicyTest.java
"$JAVA/java" -cp "$WORK/test" de.niknight1403.speziell.OriginPolicyTest
"$JAVA/java" -cp "$WORK/test" de.niknight1403.speziell.FileSelectionPolicyTest
"$BT/aapt2" compile --dir android/res -o "$WORK/res.zip"
"$BT/aapt2" link -I "$SDK/platforms/android-36/android.jar" --manifest android/AndroidManifest.xml --auto-add-overlay -o "$WORK/unsigned.apk" "$WORK/res.zip"
"$JAVA/javac" -source 8 -target 8 -classpath "$SDK/platforms/android-36/android.jar" -d "$WORK/classes" $(find android/src -name '*.java' -print)
"$JAVA/jar" cf "$WORK/classes.jar" -C "$WORK/classes" .
"$BT/d8" --min-api 26 --lib "$SDK/platforms/android-36/android.jar" --output "$WORK/dex" "$WORK/classes.jar"
(cd "$WORK/dex" && zip -q "$WORK/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
# Explicit beta-only identity, not a production or Play signing key. Never publish this key.
"$JAVA/keytool" -genkeypair -keystore "$WORK/preview.jks" -alias preview -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=Speziell Android Preview, O=Speziell, C=DE' >/dev/null 2>&1
APK="$OUT/Speziell-0.1.0-beta.4-intern.apk"
"$BT/apksigner" sign --ks "$WORK/preview.jks" --ks-key-alias preview --ks-pass pass:android --key-pass pass:android --out "$APK" "$WORK/aligned.apk"
"$BT/apksigner" verify --verbose --print-certs "$APK" | tee "$OUT/signature.txt"
"$BT/aapt2" dump badging "$APK" > "$OUT/package.txt"
grep -q "name='de.niknight1403.speziell.preview.beta4' versionCode='4' versionName='0.1.0-beta.4'" "$OUT/package.txt"
node scripts/internal-android-artifact.mjs write "$APK" "$OUT/package.txt" "$OUT/ANDROID_CANDIDATE_TEST_MANIFEST.json"
(cd "$OUT" && sha256sum Speziell-0.1.0-beta.4-intern.apk ANDROID_CANDIDATE_TEST_MANIFEST.json > SHA256SUMS)
git rev-parse HEAD > "$OUT/SOURCE_REVISION"
