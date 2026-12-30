#!/usr/bin/env bash
set -euo pipefail
OUT="$1"
APK="$2"
mkdir -p "$OUT"
ADB_BIN="$(command -v adb)"
RUNNER_TEMP="${RUNNER_TEMP:-}"
ANDROID_USER_HOME="${ANDROID_USER_HOME:-}"
ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-}"
SERIAL="$("$ADB_BIN" get-serialno | tr -d '\r')"
CONNECTED_DEVICES="$("$ADB_BIN" devices | awk 'NR>1 && NF>=2 {print $1 " " $2}')"
AVD_NAME="$("$ADB_BIN" -s "$SERIAL" emu avd name | sed -n '1p' | tr -d '\r')"
CONFIG_PRESENT=false
if [[ -f "$ANDROID_AVD_HOME/SpeziellTest.avd/config.ini" && ! -L "$ANDROID_AVD_HOME/SpeziellTest.avd/config.ini" && -f "$ANDROID_AVD_HOME/SpeziellTest.ini" && ! -L "$ANDROID_AVD_HOME/SpeziellTest.ini" ]]; then CONFIG_PRESENT=true; fi
node scripts/internal-android-artifact.mjs verify-guest "$RUNNER_TEMP" "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME" "$SERIAL" "$AVD_NAME" "$CONNECTED_DEVICES" "$CONFIG_PRESENT" | tee "$OUT/guest-target-verified.txt"
adb() { "$ADB_BIN" -s "$SERIAL" "$@"; }
PACKAGE=de.niknight1403.speziell.preview.beta4
ACTIVITY="$PACKAGE/de.niknight1403.speziell.MainActivity"
CANDIDATE_MANIFEST="$(dirname "$APK")/ANDROID_CANDIDATE_TEST_MANIFEST.json"
PACKAGE_DUMP="$(dirname "$APK")/package.txt"
EXPECTED_APK_SHA256="$(node scripts/internal-android-artifact.mjs verify "$APK" "$PACKAGE_DUMP" "$CANDIDATE_MANIFEST")"
[[ "$EXPECTED_APK_SHA256" =~ ^[a-f0-9]{64}$ ]]
cp "$CANDIDATE_MANIFEST" "$OUT/candidate-test-manifest.json"
printf 'PASS S119 exact candidate package/version/APK digest verified: %s\n' "$EXPECTED_APK_SHA256" | tee "$OUT/candidate-artifact-verified.txt"
# Real Android guest; no production login, signup, contact, or data mutation.
for attempt in $(seq 1 90); do
  if [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then break; fi
  sleep 3
done
[[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" == 1 ]]
# Keep the dedicated emulator awake; this is not a real user's handset.
adb shell svc power stayon true
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard || true
adb shell input keyevent 82
adb shell cmd connectivity airplane-mode disable
adb shell svc wifi enable
adb shell svc data enable
for attempt in $(seq 1 20); do
  adb shell dumpsys connectivity > "$OUT/online-network.txt"
  if grep -Eq 'Active default network: [0-9]+' "$OUT/online-network.txt"; then break; fi
  sleep 3
done
grep -Eq 'Active default network: [0-9]+' "$OUT/online-network.txt"
# Verify read-only live health and the independent public signup switch.
# Never POST to the live registration or admin endpoints.
curl --fail --silent --show-error --max-time 25 https://speziell-production.up.railway.app/health/ready > "$OUT/host-health.txt"
curl --fail --silent --show-error --max-time 25 https://speziell-production.up.railway.app/legal/status > "$OUT/host-legal-status.json"
python3 - "$OUT/host-legal-status.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
assert d.get('publicSignupAllowed') is False, 'Internal release requires actual closed public signup'
assert d.get('imprintConfigured') is False and d.get('privacyConfigured') is False, 'Internal release requires closed legal notices'
print('Verified live public signup status: closed')
PY
# Read-only access control: no protected pilot bytes may be returned to an
# unauthenticated guest. Verify HTTP status, private/no-store separately.
for route in /studio/pilot /studio/pilot/evidence; do
  code=$(curl --silent --show-error --max-time 25 -o /dev/null -D "$OUT/pilot-headers.tmp" -w '%{http_code}' "https://speziell-production.up.railway.app$route")
  test "$code" = 401
  grep -Eiq '^cache-control: private, no-store' "$OUT/pilot-headers.tmp"
  printf '%s %s private, no-store\n' "$route" "$code" >> "$OUT/pilot-safe.txt"
  rm -f "$OUT/pilot-headers.tmp"
done
adb shell ping -c 1 -W 2 speziell-production.up.railway.app > "$OUT/guest-dns.txt" 2>&1 || true
adb shell wm size 720x1280
adb shell wm density 320
adb install -r "$APK" | tee "$OUT/install.txt"
grep -q Success "$OUT/install.txt"
adb shell dumpsys package "$PACKAGE" > "$OUT/installed-package.txt"
grep -Eq 'versionCode=4([[:space:]]|$)' "$OUT/installed-package.txt"
grep -Fq 'versionName=0.1.0-beta.4' "$OUT/installed-package.txt"
mapfile -t installedPaths < <(adb shell pm path "$PACKAGE" | tr -d '\r' | sed '/^$/d')
[[ ${#installedPaths[@]} -eq 1 && "${installedPaths[0]}" == package:/data/app/*/base.apk ]]
installedPath="${installedPaths[0]#package:}"
installedHash="$(adb exec-out cat "$installedPath" | sha256sum | awk '{print $1}')"
[[ "$installedHash" == "$EXPECTED_APK_SHA256" ]]
printf '%s\n' "$installedHash" > "$OUT/installed-apk-sha256.txt"
# Clean this test-only package per cycle; never touch any actual device or old Beta1 package.
adb shell am force-stop "$PACKAGE"
adb shell pm clear "$PACKAGE" | grep -q Success
adb logcat -c
adb shell am start -W -n "$ACTIVITY" | tee "$OUT/launch.txt"
grep -F 'Status: ok' "$OUT/launch.txt"
wait_ui() {
  local expected="$1" name="$2" motion="${3:-none}"
  for attempt in $(seq 1 18); do
    if adb shell uiautomator dump /sdcard/speziell-ui.xml >/dev/null 2>&1 && adb pull /sdcard/speziell-ui.xml "$OUT/$name.xml" >/dev/null 2>&1 && grep -Fq "$expected" "$OUT/$name.xml"; then
      adb exec-out screencap -p > "$OUT/$name.png"
      return 0
    fi
    if (( attempt % 3 == 0 )); then
      if [[ "$motion" == down ]]; then adb shell input swipe 360 1100 360 480 350; fi
      if [[ "$motion" == up ]]; then adb shell input swipe 360 480 360 1100 350; fi
    fi
    sleep 3
  done
  adb exec-out screencap -p > "$OUT/$name-failure.png" || true
  adb logcat -d -s SpeziellWeb:W chromium:E AndroidRuntime:E > "$OUT/$name-webview.txt" || true
  echo "Required UI not visible: $name" >&2
  return 1
}
tap_text() {
  local label="$1" file="$2"
  local x y
  read -r x y < <(python3 - "$file" "$label" <<'PY'
import re,sys,xml.etree.ElementTree as ET
for n in ET.parse(sys.argv[1]).iter('node'):
    if n.get('text')==sys.argv[2]:
        pts=re.findall(r'\d+',n.get('bounds',''))
        if len(pts)!=4: continue
        x1,y1,x2,y2=map(int,pts)
        if 0<=x1<x2<=720 and 0<=y1<y2<=1280:
            print((x1+x2)//2,(y1+y2)//2); break
else: raise SystemExit('Required control missing')
PY
)
  adb shell input tap "$x" "$y"
}
if ! wait_ui 'Neu registrieren' app-live down; then
  # One bounded recovery for a real guest when the independent, read-only host
  # preflight already passed. Diagnose only known unauthenticated UI flags.
  # Never accept a missing login or substitute host health for a WebView pass.
  python3 - "$OUT/app-live.xml" <<'PY'
import os,sys,xml.etree.ElementTree as ET
known=('Neu laden','Erneut versuchen','Verbindung nicht verfügbar','Neu registrieren','Konto anlegen','Anmelden','Anfragen')
try:
    texts={n.get('text') for n in ET.parse(sys.argv[1]).iter('node')}
    nodes=list(ET.parse(sys.argv[1]).iter('node'))
    print('Guest UI diagnostic: '+', '.join(k+'='+str(k in texts) for k in known))
    print('Guest package diagnostic: '+','.join(sorted({n.get('package','') for n in nodes if n.get('package')})[:12]))
except (OSError,ET.ParseError):
    print('Guest UI diagnostic: no readable XML')
PY
  adb shell dumpsys window | grep -E 'mCurrentFocus=|mFocusedApp=' | head -2 || true
  adb shell dumpsys power | grep -E 'mWakefulness=|Display Power: state=' | head -2 || true
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell wm dismiss-keyguard || true
  focus=$(adb shell dumpsys window | grep -m1 'mCurrentFocus=' || true)
  focused=$(adb shell dumpsys window | grep -m1 'mFocusedApp=' || true)
  if [[ "$focus" == *'Application Not Responding: com.google.android.apps.nexuslauncher'* && "$focused" == *"$ACTIVITY"* ]]; then
    # Only this observed system-launcher ANR on the dedicated emulator can
    # be dismissed. Never dismiss an ANR of Speziell or another application.
    [[ "$(adb get-serialno)" =~ ^emulator-[0-9]+$ ]]
    echo 'Recovering exact system launcher ANR; product UI still required.'
    adb shell am force-stop com.google.android.apps.nexuslauncher
    adb shell am start -W -n "$ACTIVITY" | tee "$OUT/launch-recovery.txt"
    grep -F 'Status: ok' "$OUT/launch-recovery.txt"
  elif [[ "$focus" == *'Application Not Responding:'* ]]; then
    echo 'Unexpected ANR; refusing to bypass required guest test.' >&2; exit 1
  elif grep -Fq 'text="Erneut versuchen"' "$OUT/app-live.xml"; then
    tap_text 'Erneut versuchen' "$OUT/app-live.xml"
  elif grep -Fq 'text="Neu laden"' "$OUT/app-live.xml"; then
    tap_text 'Neu laden' "$OUT/app-live.xml"
  else
    # The previously hard-coded reload control need not be visible on a
    # stalled guest. Restart this exact test Activity once, no data change.
    adb shell am force-stop "$PACKAGE"
    adb shell am start -W -n "$ACTIVITY" | tee "$OUT/launch-recovery.txt"
    grep -F 'Status: ok' "$OUT/launch-recovery.txt"
  fi
  wait_ui 'Neu registrieren' app-live down
fi
grep -Fq 'Interner Test · 0.1.0-beta.4' "$OUT/app-live.xml"
grep -Fq 'Anfragen' "$OUT/app-live.xml"
# S108: verify the actual candidate hierarchy in landscape; this is an
# isolated emulator check, not a physical-device claim.
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
rm -f "$OUT/app-landscape.xml"
landscape_ready=0
for attempt in $(seq 1 18); do
  adb shell uiautomator dump /sdcard/speziell-ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/speziell-ui.xml "$OUT/app-landscape.xml" >/dev/null 2>&1 || true
  if [[ -s "$OUT/app-landscape.xml" ]] && node scripts/internal-android-candidate.mjs "$OUT/app-landscape.xml" 320 >/dev/null 2>&1; then
    landscape_ready=1
    break
  fi
  sleep 1
done
[[ "$landscape_ready" == 1 ]]
node scripts/internal-android-candidate.mjs "$OUT/app-landscape.xml" 320
adb shell settings put system user_rotation 0
wait_ui 'Konto anlegen' signup-ui down
python3 - "$OUT/signup-ui.xml" <<'PY'
import sys,xml.etree.ElementTree as ET
nodes=[n for n in ET.parse(sys.argv[1]).iter('node') if n.get('text')=='Konto anlegen']
assert nodes and any(n.get('enabled')=='false' for n in nodes), 'Registration control must be disabled'
print('Verified disabled real WebView signup control')
PY
# Navigate the public legal notice only if the read-only status confirms no
# operator information is configured. Do not retain operator details in test output.
if python3 -c 'import json,sys;sys.exit(0 if json.load(open(sys.argv[1])).get("imprintConfigured") is False else 1)' "$OUT/host-legal-status.json"; then
  wait_ui 'Impressum' legal-link up
  tap_text 'Impressum' "$OUT/legal-link.xml"
  wait_ui 'Noch nicht vollständig konfiguriert' legal-notice
  tap_text 'Studio' "$OUT/legal-notice.xml"
else
  tap_text 'Studio' "$OUT/signup-ui.xml"
fi
wait_ui 'Nutze dieselben Zugangsdaten' studio-live
! grep -Eq '14-Tage-Pilot starten|Pilot öffnen' "$OUT/studio-live.xml"
echo 'PASS Studio login visible; no unauthenticated pilot start control, actual protected pilot endpoints HTTP 401 private/no-store.'
# Test actual disconnected guest; force-stop and clear this test-only package.
adb shell am force-stop "$PACKAGE"
adb shell pm clear "$PACKAGE" | grep -q Success
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
for attempt in $(seq 1 10); do
 if adb shell dumpsys connectivity | grep -F 'Active default network: none' > "$OUT/offline.txt"; then break; fi
 sleep 2
done
grep -Fq 'Active default network: none' "$OUT/offline.txt"
adb shell am start -W -n "$ACTIVITY" | tee "$OUT/offline-launch.txt"
wait_ui 'Verbindung nicht verfügbar' offline-ui
grep -Fq 'Erneut versuchen' "$OUT/offline-ui.xml"
adb shell cmd connectivity airplane-mode disable
adb shell svc wifi enable
adb shell svc data enable
for attempt in $(seq 1 20); do
  adb shell dumpsys connectivity > "$OUT/recovered-network.txt"
  if grep -Eq 'Active default network: [0-9]+' "$OUT/recovered-network.txt"; then break; fi
  sleep 3
done
grep -Eq 'Active default network: [0-9]+' "$OUT/recovered-network.txt"
tap_text 'Erneut versuchen' "$OUT/offline-ui.xml"
wait_ui 'Neu registrieren' recovered-live down
wait_ui 'Konto anlegen' recovered-signup down
python3 - "$OUT/recovered-signup.xml" <<'PY'
import sys,xml.etree.ElementTree as ET
nodes=[n for n in ET.parse(sys.argv[1]).iter('node') if n.get('text')=='Konto anlegen']
assert nodes and any(n.get('enabled')=='false' for n in nodes), 'Registration remains disabled after network recovery'
PY
adb logcat -d -b crash > "$OUT/crash.txt"
! grep -Fq "Process: $PACKAGE" "$OUT/crash.txt"
echo 'PASS actual emulator install, internal beta version, closed signup, Studio, protected pilot gate, actual offline and online recovery without production writes.'
