#!/usr/bin/env bash
set -euo pipefail
OUT="${1:-android-out}"
PACKAGE=de.niknight1403.speziell.preview
ACTIVITY="$PACKAGE/de.niknight1403.speziell.MainActivity"
# Real Android guest, not browser mocks; exercise only public login surfaces.
for attempt in $(seq 1 90); do
  if [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then break; fi
  sleep 3
done
[[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" == 1 ]]
adb shell input keyevent 82
# Keep the real guest online and wait for an actual default network before launch.
adb shell cmd connectivity airplane-mode disable
adb shell svc wifi enable
adb shell svc data enable
for attempt in $(seq 1 20); do
  adb shell dumpsys connectivity > "$OUT/online-network.txt"
  if grep -Eq 'Active default network: [0-9]+' "$OUT/online-network.txt"; then break; fi
  sleep 3
done
grep -Eq 'Active default network: [0-9]+' "$OUT/online-network.txt"
# Also record host HTTPS availability and guest DNS resolution without bypassing TLS.
curl --fail --silent --show-error --max-time 25 https://speziell-production.up.railway.app/health/ready > "$OUT/host-health.txt"
adb shell ping -c 1 -W 2 speziell-production.up.railway.app > "$OUT/guest-dns.txt" 2>&1 || true
adb shell wm size 720x1280
adb shell wm density 320
adb install -r "$OUT/Speziell-0.1.0-beta.1.apk" | tee "$OUT/install.txt"
grep -q Success "$OUT/install.txt"
adb logcat -c
adb shell am start -W -n "$ACTIVITY" | tee "$OUT/launch.txt"
grep -F 'Status: ok' "$OUT/launch.txt"
wait_ui() {
  local expected="$1" name="$2"
  for attempt in $(seq 1 18); do
    if adb shell uiautomator dump /sdcard/speziell-ui.xml >/dev/null 2>&1 && adb pull /sdcard/speziell-ui.xml "$OUT/$name.xml" >/dev/null 2>&1 && grep -Fq "$expected" "$OUT/$name.xml"; then
      adb exec-out screencap -p > "$OUT/$name.png"
      return 0
    fi
    sleep 3
  done
  adb exec-out screencap -p > "$OUT/$name-failure.png" || true
  adb logcat -d -s SpeziellWeb:W chromium:E AndroidRuntime:E > "$OUT/$name-webview.txt" || true
  cat "$OUT/$name-webview.txt" >&2
  echo "Required UI not visible: $name" >&2
  return 1
}
if ! wait_ui 'Neu registrieren' app-live; then
  # In case the free service was waking, exercise the actual native reload control once.
  read -r rx ry < <(python3 - "$OUT/app-live.xml" <<'PY'
import re,sys,xml.etree.ElementTree as ET
for n in ET.parse(sys.argv[1]).iter("node"):
    if n.get("text")=="Neu laden" and n.get("class")=="android.widget.Button":
        x1,y1,x2,y2=map(int,re.findall(r"\d+",n.get("bounds","")))
        assert 0<=x1<x2<=720 and 0<=y1<y2<=1280
        print((x1+x2)//2,(y1+y2)//2); break
else: raise SystemExit("Reload control missing")
PY
)
  adb shell input tap "$rx" "$ry"
  wait_ui 'Neu registrieren' app-live
fi
grep -Fq 'Anfragen' "$OUT/app-live.xml"
# Tap the actual native Studio button via its reported accessibility bounds.
read -r x y < <(python3 - "$OUT/app-live.xml" <<'PY'
import re,sys,xml.etree.ElementTree as ET
for n in ET.parse(sys.argv[1]).iter('node'):
    if n.get('text')=='Studio' and n.get('class')=='android.widget.Button':
        x1,y1,x2,y2=map(int,re.findall(r'\d+',n.get('bounds','')))
        assert 0<=x1<x2<=720 and 0<=y1<y2<=1280
        print((x1+x2)//2,(y1+y2)//2); break
else: raise SystemExit('Studio control missing')
PY
)
adb shell input tap "$x" "$y"
wait_ui 'Nutze dieselben Zugangsdaten' studio-live
# Test actual disconnected guest; force-stop and clear WebView data on TEST emulator only.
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
adb logcat -d -b crash > "$OUT/crash.txt"
! grep -Fq "Process: $PACKAGE" "$OUT/crash.txt"
echo 'PASS actual emulator install, public app, Studio navigation, and offline recovery screen.'
