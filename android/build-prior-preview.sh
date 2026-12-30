#!/usr/bin/env bash
set -euo pipefail
# CI-only reproducible coexistence proof. Build the previously delivered source
# into a throwaway APK outside the encrypted candidate bundle.
[[ "${CI:-}" == true && -d "${RUNNER_TEMP:-}" ]]
cd "$(dirname "$0")/.."
OUT="$1"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
previous=981992e46df8906299f7ee871c58368fc776b8dd
prior="$RUNNER_TEMP/speziell-prior-beta3"
source="$RUNNER_TEMP/speziell-prior-source"
[[ ! -e "$prior" && ! -e "$source" ]]
if ! git cat-file -e "$previous^{commit}" 2>/dev/null; then git fetch --no-tags --depth=1 origin "$previous"; fi
git worktree add --detach "$source" "$previous"
trap 'git worktree remove --force "$source"' EXIT
[[ "$(git -C "$source" rev-parse HEAD)" == "$previous" ]]
bash "$source/android/build-preview.sh" "$prior"
[[ "$(cat "$prior/SOURCE_REVISION")" == "$previous" ]]
(cd "$prior" && sha256sum -c SHA256SUMS)
grep -Fq "name='de.niknight1403.speziell.preview.beta3' versionCode='3' versionName='0.1.0-beta.3'" "$prior/package.txt"
grep -Fq 'Verified using v2 scheme (APK Signature Scheme v2): true' "$prior/signature.txt"
{
 printf 'previous_source_revision=%s\n' "$previous"
 printf 'previous_apk_sha256=%s\n' "$(awk '{print $1; exit}' "$prior/SHA256SUMS")"
 printf 'previous_package=de.niknight1403.speziell.preview.beta3\nprevious_version_code=3\nprevious_version_name=0.1.0-beta.3\n'
 printf 'signing=temporary-rebuild-not-user-installed-certificate\n'
} > "$OUT/prior-preview.txt"
echo 'PASS S41 exact previously delivered source rebuilt as distinct temporary Beta 3 package.'
