#!/usr/bin/env bash
set -euo pipefail
# No ambient DATABASE_URL, .env, production credentials or named volumes.
if [[ "${SPEZIELL_INTERNAL_TEST:-}" != 1 ]]; then
  echo 'INTERNAL_TEST_OPT_IN_REQUIRED' >&2
  exit 1
fi
command -v docker >/dev/null
command -v openssl >/dev/null
suffix="$(openssl rand -hex 10)"
schema_suffix="$(openssl rand -hex 10)"
db="speziell_internal_test_$suffix"
schema="speziell_internal_test_$schema_suffix"
role=speziell_internal_test
password="$(openssl rand -hex 24)"
if [[ "${CI:-}" == true ]]; then printf '::add-mask::%s\n' "$password"; fi
cid=''
cleanup() {
  local result=$?
  trap - EXIT
  if [[ "$cid" =~ ^[0-9a-f]{12,64}$ ]]; then
    docker stop -t 10 "$cid" >/dev/null 2>&1 || true
    local remaining
    if ! remaining="$(docker ps -a --filter "id=$cid" --format '{{.ID}}')"; then
      echo 'INTERNAL_CONTAINER_CLEANUP_UNVERIFIED' >&2; exit 1
    fi
    if [[ -n "$remaining" ]]; then echo 'INTERNAL_CONTAINER_CLEANUP_FAILED' >&2; exit 1; fi
    echo 'PASS ephemeral dedicated PostgreSQL container removed.'
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Docker gets credentials from this ephemeral isolated process only; no echo,
# no Docker image containing credentials, no persistent volume or shared DB.
cid="$(POSTGRES_USER="$role" POSTGRES_DB="$db" POSTGRES_PASSWORD="$password" docker run -d --rm \
  --name "speziell-internal-$suffix" --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=512m \
  -p 127.0.0.1::5432 -e POSTGRES_USER -e POSTGRES_DB -e POSTGRES_PASSWORD postgres:16)"
[[ "$cid" =~ ^[0-9a-f]{12,64}$ ]]
mapping="$(docker port "$cid" 5432/tcp)"
[[ "$mapping" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || { echo 'INTERNAL_DB_NOT_LOOPBACK' >&2; exit 1; }
port="${BASH_REMATCH[1]}"
for attempt in $(seq 1 50); do
  if docker exec "$cid" pg_isready -h 127.0.0.1 -U "$role" -d "$db" >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$cid" pg_isready -h 127.0.0.1 -U "$role" -d "$db" >/dev/null 2>&1
export SPEZIELL_INTERNAL_TEST_DATABASE_URL="postgres://$role:$password@127.0.0.1:$port/$db"
export SPEZIELL_INTERNAL_TEST_SCHEMA="$schema"
unset password
npm run test:internal
