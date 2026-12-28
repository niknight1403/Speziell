#!/usr/bin/env bash
set -euo pipefail
# CI-only disposable WebView test package. Never changes the exact production
# APK, origin policy, manifest or signer. Never include it in delivery evidence.
[[ "${SPEZIELL_INTERNAL_TEST:-}" == 1 && "${CI:-}" == true && -d "${RUNNER_TEMP:-}" ]]
cd "$(dirname "$0")/.."
OUT="$RUNNER_TEMP/speziell-media-fixture.apk"
[[ ! -e "$OUT" ]]
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?Android SDK required}}"; BT="$SDK/build-tools/36.0.0"; JAVA="${JAVA_HOME:?JDK required}/bin"
WORK=$(mktemp -d "$RUNNER_TEMP/speziell-media-fixture-XXXXXX"); trap 'rm -rf "$WORK"' EXIT
cp -R android/src "$WORK/src"; cp android/AndroidManifest.xml "$WORK/AndroidManifest.xml"
python3 - "$WORK" <<'PY'
import pathlib,sys
root=pathlib.Path(sys.argv[1]); java=root/'src/de/niknight1403/speziell'
p=root/'AndroidManifest.xml'; s=p.read_text(); assert 'de.niknight1403.speziell.preview.beta3' in s and 'android:usesCleartextTraffic="false"' in s
p.write_text(s.replace('de.niknight1403.speziell.preview.beta3','de.niknight1403.speziell.fixture.s33').replace('android:usesCleartextTraffic="false"','android:usesCleartextTraffic="true"').replace('Speziell Intern Beta 3','Speziell CI Media Fixture'))
p=java/'OriginPolicy.java'; s=p.read_text(); assert 'speziell-production.up.railway.app' in s
s=s.replace('speziell-production.up.railway.app','127.0.0.1').replace('"https://" + HOST','"http://" + HOST + ":18765"').replace('"https".equalsIgnoreCase(uri.getScheme())','"http".equalsIgnoreCase(uri.getScheme())').replace('(uri.getPort() == -1 || uri.getPort() == 443)','uri.getPort() == 18765'); assert 'railway.app' not in s; p.write_text(s)
p=java/'MainActivity.java'; s=p.read_text(); assert 'setWebContentsDebuggingEnabled(false)' in s; p.write_text(s.replace('setWebContentsDebuggingEnabled(false)','setWebContentsDebuggingEnabled(true)'))
PY
export PATH="$JAVA:$PATH"
mkdir -p "$WORK/classes" "$WORK/dex"
"$BT/aapt2" compile --dir android/res -o "$WORK/res.zip"
"$BT/aapt2" link -I "$SDK/platforms/android-36/android.jar" --manifest "$WORK/AndroidManifest.xml" --auto-add-overlay -o "$WORK/unsigned.apk" "$WORK/res.zip"
"$JAVA/javac" -source 8 -target 8 -classpath "$SDK/platforms/android-36/android.jar" -d "$WORK/classes" $(find "$WORK/src" -name '*.java' -print)
"$JAVA/jar" cf "$WORK/classes.jar" -C "$WORK/classes" .
"$BT/d8" --min-api 26 --lib "$SDK/platforms/android-36/android.jar" --output "$WORK/dex" "$WORK/classes.jar"
(cd "$WORK/dex" && zip -q "$WORK/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
"$JAVA/keytool" -genkeypair -keystore "$WORK/fixture.jks" -alias fixture -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 30 -dname 'CN=Speziell Disposable Fixture' >/dev/null 2>&1
"$BT/apksigner" sign --ks "$WORK/fixture.jks" --ks-key-alias fixture --ks-pass pass:android --key-pass pass:android --out "$OUT" "$WORK/aligned.apk"
"$BT/apksigner" verify "$OUT"
badging=$("$BT/aapt2" dump badging "$OUT"); grep -Fq "name='de.niknight1403.speziell.fixture.s33'" <<< "$badging"
echo 'PASS S33 separate throwaway Android fixture APK; delivered APK unchanged.'
