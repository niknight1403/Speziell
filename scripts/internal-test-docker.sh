#!/usr/bin/env bash
set -euo pipefail
# No ambient DATABASE_URL, .env, production credentials or named volumes.
if [[ "${SPEZIELL_INTERNAL_TEST:-}" != 1 ]]; then
  echo 'INTERNAL_TEST_OPT_IN_REQUIRED' >&2
  exit 1
fi
command -v docker >/dev/null
command -v openssl >/dev/null
# Explicit local Docker socket; no ambient remote Docker context/credentials.
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
[[ -S /var/run/docker.sock ]] || { echo 'INTERNAL_LOCAL_DOCKER_REQUIRED' >&2; exit 1; }
docker_local(){ command docker --host unix:///var/run/docker.sock "$@"; }
suffix="$(openssl rand -hex 10)"
schema_suffix="$(openssl rand -hex 10)"
db="speziell_internal_test_$suffix"
schema="speziell_internal_test_$schema_suffix"
role=speziell_internal_test
password="$(openssl rand -hex 24)"
restore_db="speziell_internal_test_$(openssl rand -hex 10)"
restore_password="$(openssl rand -hex 24)"
if [[ "${CI:-}" == true ]]; then printf '::add-mask::%s\n' "$password" "$restore_password"; fi
cid=''
restore_cid=''
cleanup_failure() { printf '%s marker=%s\n' "$1" "$suffix" >&2; }
cleanup_one() {
  local own="$1" kind="$2"
  [[ -z "$own" ]] && return 0
  [[ "$own" =~ ^[0-9a-f]{64}$ ]] || { cleanup_failure INTERNAL_CONTAINER_ID_INVALID; return 1; }
  docker_local stop -t 10 "$own" >/dev/null 2>&1 || true
  local remaining verified=0 attempt
  for attempt in $(seq 1 40); do
    if ! remaining="$(docker_local ps -a --no-trunc --filter "id=$own" --format '{{.ID}}' 2>/dev/null)"; then
      cleanup_failure INTERNAL_CONTAINER_CLEANUP_UNVERIFIED; return 1
    fi
    if [[ -z "$remaining" ]]; then verified=1; break; fi
    [[ "$remaining" == "$own" ]] || { cleanup_failure INTERNAL_CONTAINER_ID_MISMATCH; return 1; }
    if [[ "$attempt" == 20 ]]; then docker_local rm -f "$own" >/dev/null 2>&1 || true; fi
    sleep .25
  done
  [[ "$verified" == 1 ]] || { cleanup_failure INTERNAL_CONTAINER_CLEANUP_FAILED; return 1; }
  if [[ "$kind" == source ]]; then echo 'PASS ephemeral dedicated PostgreSQL container removed.'
  else echo 'PASS S29 ephemeral dedicated restore PostgreSQL container removed.'; fi
}
cleanup() {
  local result=$?
  trap - EXIT
  # Always try both independent exact-owned cleanup paths, even if one fails.
  if ! cleanup_one "$restore_cid" restore; then result=1; fi
  if ! cleanup_one "$cid" source; then result=1; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Docker gets credentials from this ephemeral isolated process only; no echo,
# no Docker image containing credentials, no persistent volume or shared DB.
cid="$(POSTGRES_USER="$role" POSTGRES_DB="$db" POSTGRES_PASSWORD="$password" docker_local run -d --rm \
  --name "speziell-internal-$suffix" --label "io.speziell.fixture=$suffix" --label io.speziell.fixture.role=source --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=512m \
  -p 127.0.0.1::5432 -e POSTGRES_USER -e POSTGRES_DB -e POSTGRES_PASSWORD postgres:16 2>/dev/null)" || { echo 'INTERNAL_SOURCE_CONTAINER_START_FAILED' >&2; exit 1; }
[[ "$cid" =~ ^[0-9a-f]{64}$ ]] || { echo 'INTERNAL_SOURCE_CONTAINER_ID_INVALID' >&2; exit 1; }
mapping="$(docker_local port "$cid" 5432/tcp 2>/dev/null)" || { echo 'INTERNAL_SOURCE_PORT_LOOKUP_FAILED' >&2; exit 1; }
[[ "$mapping" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || { echo 'INTERNAL_DB_NOT_LOOPBACK' >&2; exit 1; }
port="${BASH_REMATCH[1]}"
for attempt in $(seq 1 50); do
  if docker_local exec "$cid" pg_isready -h 127.0.0.1 -U "$role" -d "$db" >/dev/null 2>&1; then break; fi
  sleep 1
done
docker_local exec "$cid" pg_isready -h 127.0.0.1 -U "$role" -d "$db" >/dev/null 2>&1 || { echo 'INTERNAL_SOURCE_DB_NOT_READY' >&2; exit 1; }
# Separate fresh restore database, same schema name only for portable archive.
restore_cid="$(POSTGRES_USER="$role" POSTGRES_DB="$restore_db" POSTGRES_PASSWORD="$restore_password" docker_local run -d --rm \
  --name "speziell-internal-restore-$suffix" --label "io.speziell.fixture=$suffix" --label io.speziell.fixture.role=restore \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=512m -p 127.0.0.1::5432 \
  -e POSTGRES_USER -e POSTGRES_DB -e POSTGRES_PASSWORD postgres:16 2>/dev/null)" || { echo 'INTERNAL_RESTORE_CONTAINER_START_FAILED' >&2; exit 1; }
[[ "$restore_cid" =~ ^[0-9a-f]{64}$ && "$restore_cid" != "$cid" ]] || { echo 'INTERNAL_RESTORE_CONTAINER_ID_INVALID' >&2; exit 1; }
restore_mapping="$(docker_local port "$restore_cid" 5432/tcp 2>/dev/null)" || { echo 'INTERNAL_RESTORE_PORT_LOOKUP_FAILED' >&2; exit 1; }
[[ "$restore_mapping" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || { echo 'INTERNAL_RESTORE_NOT_LOOPBACK' >&2; exit 1; }
restore_port="${BASH_REMATCH[1]}"
[[ "$restore_port" != "$port" && "$restore_db" != "$db" ]]
for attempt in $(seq 1 50); do
  if docker_local exec "$restore_cid" pg_isready -h 127.0.0.1 -U "$role" -d "$restore_db" >/dev/null 2>&1; then break; fi
  sleep 1
done
docker_local exec "$restore_cid" pg_isready -h 127.0.0.1 -U "$role" -d "$restore_db" >/dev/null 2>&1 || { echo 'INTERNAL_RESTORE_DB_NOT_READY' >&2; exit 1; }
export SPEZIELL_INTERNAL_TEST_SOURCE_CONTAINER_ID="$cid"
export SPEZIELL_INTERNAL_TEST_RESTORE_CONTAINER_ID="$restore_cid"
export SPEZIELL_INTERNAL_TEST_DOCKER_MARKER="$suffix"
export SPEZIELL_INTERNAL_TEST_RESTORE_DATABASE_URL="postgres://$role:$restore_password@127.0.0.1:$restore_port/$restore_db"
export SPEZIELL_INTERNAL_TEST_DATABASE_URL="postgres://$role:$password@127.0.0.1:$port/$db"
export SPEZIELL_INTERNAL_TEST_SCHEMA="$schema"
unset password restore_password
npm run test:internal
