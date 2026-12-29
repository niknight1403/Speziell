#!/usr/bin/env bash
set -euo pipefail
[[ "${CI:-}" == true && -d "${RUNNER_TEMP:-}" ]]
MODE="$1"; OUT="$2"; ARG="$3"
old=de.niknight1403.speziell.preview.beta3
new=de.niknight1403.speziell.preview.beta4
[[ "$old" != "$new" && "$(adb get-serialno)" =~ ^emulator-[0-9]+$ ]]
[[ -s "$OUT/prior-preview.txt" ]]
snapshot(){
  local raw
  raw="$(adb shell dumpsys package "$old" | tr -d '\r')"
  grep -Eq 'versionCode=3([[:space:]]|$)' <<< "$raw"
  grep -Fq 'versionName=0.1.0-beta.3' <<< "$raw"
  # Actual stable package installation metadata, not user data.
  adb shell pm path "$old" | tr -d '\r' | grep -E '^package:' | sort
  grep -E '^ +((userId|appId)=[0-9]+|firstInstallTime=|lastUpdateTime=|versionCode=|versionName=)' <<< "$raw" | sort
}
case "$MODE" in
 before)
   [[ "$ARG" == "$RUNNER_TEMP/speziell-prior-beta3/Speziell-0.1.0-beta.3-intern.apk" && -s "$ARG" ]]
   installed="$(adb shell pm list packages | tr -d '\r')"
   if grep -Fxq "package:$old" <<< "$installed" || grep -Fxq "package:$new" <<< "$installed"; then echo 'S41 expected fresh guest without old or new preview' >&2; exit 1; fi
   adb install "$ARG" | grep -Fq Success
   snapshot > "$OUT/prior-preview-baseline.txt"
   test -s "$OUT/prior-preview-baseline.txt"
   echo 'PASS S41 actual prior Beta 3 guest installation before Beta 4.'
   ;;
 verify)
   [[ "$ARG" == cycle1 || "$ARG" == cycle2 ]]
   localproof="$OUT/prior-preview-$ARG.txt"
   snapshot > "$localproof"
   cmp "$OUT/prior-preview-baseline.txt" "$localproof"
   adb shell pm path "$new" | grep -Eq '^package:'
   newraw="$(adb shell dumpsys package "$new")"
   grep -Eq 'versionCode=4([[:space:]]|$)' <<< "$newraw"
   printf 'PASS S41 separately installed prior Beta 3 unchanged after actual Beta 4 %s.\n' "$ARG" >> "$localproof"
   cat "$localproof" | tail -1
   ;;
 *) exit 2;;
esac
