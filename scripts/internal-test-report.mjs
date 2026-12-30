const SAFE_ERROR_CODES = new Set([
  'INTERNAL_TEST_OPT_IN_REQUIRED',
  'DEDICATED_TEST_DB_AND_SCHEMA_REQUIRED',
  'INVALID_INTERNAL_TEST_DSN',
  'UNSAFE_INTERNAL_TEST_DSN',
  'INVALID_INTERNAL_SCHEMA',
  'INTERNAL_DB_IDENTITY_MISMATCH',
  'INTERNAL_DB_NOT_EMPTY',
  'INTERNAL_SCHEMA_ISOLATION_MISMATCH',
  'INTERNAL_NETWORK_NON_LOOPBACK_BLOCKED',
]);

function safeErrorCode(error) {
  try {
    const candidate = error && typeof error === 'object' ? error.code : undefined;
    return SAFE_ERROR_CODES.has(candidate) ? candidate : 'INTERNAL_FAILURE';
  } catch {
    return 'INTERNAL_FAILURE';
  }
}

export function formatInternalTestFailure(error) {
  return `INTERNAL_TEST_FAILURE:${safeErrorCode(error)}`;
}

const RUN_MARKER = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function formatInternalCleanupFailure(marker) {
  const safeMarker = typeof marker === 'string' && RUN_MARKER.test(marker) ? marker : 'UNKNOWN';
  return `INTERNAL_TEST_CLEANUP_UNVERIFIED marker=${safeMarker}`;
}

export function installSafeTestFailureHandler() {
  let reported = false;
  const report = (error) => {
    if (reported) return;
    reported = true;
    process.stderr.write(`${formatInternalTestFailure(error)}\n`);
    process.exitCode = 1;
  };
  process.on('uncaughtException', report);
  process.on('unhandledRejection', report);
}
