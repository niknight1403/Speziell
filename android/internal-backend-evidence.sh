#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${SPEZIELL_INTERNAL_TEST:-}" == 1 ]] || { echo INTERNAL_TEST_OPT_IN_REQUIRED >&2; exit 1; }
out="$1"
mkdir -p "$out/backend"
npm ci --legacy-peer-deps
npm run typecheck
npm run build
# No service credentials are accepted. Each wrapper invocation independently
# creates two randomly named local containers and a marked synthetic schema,
# runs all browser/PG checks including restore, and proves exact cleanup.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for cycle in 1 2; do
  log="$work/cycle$cycle.log"
  npm run test:internal:docker 2>&1 | tee "$log"
  # Only audited PASS summaries can enter the encrypted bundle. Never archive
  # Docker/Chrome raw logs, generated credentials, DB dumps or fixture records.
  grep '^PASS ' "$log" > "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS actual loopback backend public and legal flags closed' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS zero inquiry/message/credit/candidate writes and pilot still ready/locked' "$out/backend/cycle$cycle.txt"
  for sprint in 22 23 24 25 26 27 28 29 31 32 33 34 35 36 37 38 39 40 41; do grep -Fq "PASS S$sprint " "$out/backend/cycle$cycle.txt"; done
  grep -Fq 'PASS M03 actual PostgreSQL exact keyset filters' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS M04 actual PostgreSQL exact safety declarations' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS M05 actual integrated owner-admin-buyer Unikate lifecycle' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS I01 actual admin-only PostgreSQL overview' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS I05 actual integrated workshop proof' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS I04 actual private inquiry and business' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS I03 actual authenticated local service' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS I02 actual owner-bound PostgreSQL queue' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS M02 actual PostgreSQL owner media and internal revision-bound review' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS M01 actual PostgreSQL authenticated private Unikate drafts' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS S29 actual pg_restore single transaction' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS S29 actual restored server and Chromium' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS S29 original quiesced source canonical fingerprint unchanged' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS S29 own private dump/tamper folder removed' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS S29 ephemeral dedicated restore PostgreSQL container removed.' "$out/backend/cycle$cycle.txt"
  grep -Fq 'PASS ephemeral dedicated PostgreSQL container removed.' "$out/backend/cycle$cycle.txt"
  echo "PASS independent backend/PG/Chrome/restore acceptance cycle $cycle."
done
# Different random synthetic rows and dump hashes provide evidence that this
# was not a replay of the first cycle's report.
hash1=$(sed -nE 's/^PASS S29 actual pg_dump.*SHA256 ([0-9a-f]{64}),.*/\1/p' "$out/backend/cycle1.txt")
hash2=$(sed -nE 's/^PASS S29 actual pg_dump.*SHA256 ([0-9a-f]{64}),.*/\1/p' "$out/backend/cycle2.txt")
[[ "$hash1" =~ ^[0-9a-f]{64}$ && "$hash2" =~ ^[0-9a-f]{64}$ && "$hash1" != "$hash2" ]]
echo 'PASS two distinct real synthetic PostgreSQL backup/restore archives.'
