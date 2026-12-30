import type { FastifyBaseLogger, FastifyReply } from 'fastify';

export interface SafeApiError {
  status: number;
  error: string;
  logLevel?: 'warn' | 'error';
  logMessage?: string;
}

const transportCodes = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EHOSTUNREACH',
]);

function errorCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; depth < 3 && current && typeof current === 'object'; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Classify selected server failures without returning or logging driver details. */
export function classifyApiError(error: unknown, fallback?: SafeApiError): SafeApiError {
  const code = errorCode(error);
  if (code && /^23[A-Z0-9]{3}$/.test(code)) {
    return {
      status: 409,
      error: 'DATA_CONFLICT',
      logLevel: 'warn',
      logMessage: 'Database constraint rejected request',
    };
  }
  if (code && (/^08[A-Z0-9]{3}$/.test(code) || /^57P0[123]$/.test(code) || transportCodes.has(code))) {
    return {
      status: 503,
      error: 'DATABASE_UNAVAILABLE',
      logLevel: 'error',
      logMessage: 'Database connection unavailable',
    };
  }

  const statusCode = error && typeof error === 'object'
    ? (error as { statusCode?: unknown }).statusCode
    : undefined;
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    return { status: statusCode, error: 'BAD_REQUEST' };
  }
  return fallback ?? {
    status: 500,
    error: 'INTERNAL_SERVER_ERROR',
    logLevel: 'error',
    logMessage: 'Unexpected server error',
  };
}

export function sendSafeApiError(
  error: unknown,
  reply: FastifyReply,
  logger: FastifyBaseLogger,
  fallback?: SafeApiError,
) {
  const safe = classifyApiError(error, fallback);
  if (safe.logLevel && safe.logMessage) logger[safe.logLevel](safe.logMessage);
  return reply.code(safe.status).send({ error: safe.error });
}
