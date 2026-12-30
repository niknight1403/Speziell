import { trustedProxyCidrs } from '../routes/trustedProxy.js';

export type StartupEnvironment = Readonly<Record<string, string | undefined>>;

export interface StartupConfig {
  authSecret: string;
  databaseUrl: string;
  port: number;
  bindHost: '0.0.0.0' | '127.0.0.1';
  publicUrl: string;
  trustedProxy: false | string[];
  testCheckoutEnabled: boolean;
  stripeTestSecretKey?: string;
  stripeTestWebhookSecret?: string;
  stripeWebhookSecret: string;
  mediaUrl: string;
  intakeUrl: string;
}

/** Machine-readable allowlist for security-critical runtime configuration. */
export const STARTUP_CONFIG_TABLE = [
  { name: 'AUTH_SECRET', required: true, rule: 'at least 32 characters; never included in errors' },
  { name: 'DATABASE_URL', required: true, rule: 'postgres:// or postgresql:// URI; never included in errors' },
  { name: 'PORT', required: false, rule: 'integer from 1 through 65535; default 3000' },
  { name: 'BIND_HOST', required: false, rule: '0.0.0.0 or 127.0.0.1; default 0.0.0.0' },
  { name: 'PUBLIC_URL', required: false, rule: 'absolute HTTP(S) URL without credentials, query, or fragment' },
  { name: 'RAILWAY_PUBLIC_DOMAIN', required: false, rule: 'hostname[:port] only; HTTPS fallback when PUBLIC_URL is unset' },
  { name: 'TRUST_PROXY_CIDRS', required: false, rule: 'existing bounded IPv4/IPv6 CIDR parser; empty means disabled' },
  { name: 'SPEZIELL_TEST_CHECKOUT', required: false, rule: 'true or false; production always disables test checkout' },
] as const;

function invalid(name: string, reason: string): never {
  throw new Error(`STARTUP_CONFIG_INVALID:${name}:${reason}`);
}

function parseHttpUrl(raw: string, name: string): string {
  if (raw !== raw.trim()) invalid(name, 'WHITESPACE');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return invalid(name, 'URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname ||
      parsed.username || parsed.password || parsed.search || parsed.hash) {
    return invalid(name, 'URL');
  }
  return raw;
}

function parseDatabaseUrl(raw: string | undefined): string {
  if (!raw || raw !== raw.trim()) invalid('DATABASE_URL', 'REQUIRED_OR_WHITESPACE');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return invalid('DATABASE_URL', 'URL');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || parsed.hash ||
      (!parsed.hostname && !parsed.searchParams.get('host')?.trim())) {
    return invalid('DATABASE_URL', 'URL');
  }
  return raw;
}

function parseRailwayDomain(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (raw !== raw.trim() || raw.includes('://')) invalid('RAILWAY_PUBLIC_DOMAIN', 'HOSTNAME_REQUIRED');
  let parsed: URL;
  try {
    parsed = new URL(`https://${raw}`);
  } catch {
    return invalid('RAILWAY_PUBLIC_DOMAIN', 'HOSTNAME_REQUIRED');
  }
  if (!parsed.hostname || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return invalid('RAILWAY_PUBLIC_DOMAIN', 'HOSTNAME_REQUIRED');
  }
  return raw;
}

export function parseStartupConfig(env: StartupEnvironment): StartupConfig {
  const authSecret = env.AUTH_SECRET;
  if (!authSecret || authSecret.length < 32 || /[\r\n]/.test(authSecret)) {
    invalid('AUTH_SECRET', 'MISSING_OR_TOO_SHORT');
  }

  const databaseUrl = parseDatabaseUrl(env.DATABASE_URL);
  const rawPort = env.PORT ?? '3000';
  if (!/^\d+$/.test(rawPort)) invalid('PORT', 'INTEGER_REQUIRED');
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) invalid('PORT', 'OUT_OF_RANGE');

  const rawBindHost = env.BIND_HOST ?? '0.0.0.0';
  if (rawBindHost !== '0.0.0.0' && rawBindHost !== '127.0.0.1') invalid('BIND_HOST', 'NOT_ALLOWED');

  const railwayDomain = env.PUBLIC_URL ? undefined : parseRailwayDomain(env.RAILWAY_PUBLIC_DOMAIN);
  const publicUrlCandidate = env.PUBLIC_URL || (railwayDomain ? `https://${railwayDomain}` : 'http://localhost:3000');
  const publicUrl = parseHttpUrl(publicUrlCandidate, 'PUBLIC_URL');
  const trustedProxy = trustedProxyCidrs(env.TRUST_PROXY_CIDRS);

  const checkoutFlag = env.SPEZIELL_TEST_CHECKOUT ?? 'false';
  if (checkoutFlag !== 'true' && checkoutFlag !== 'false') invalid('SPEZIELL_TEST_CHECKOUT', 'BOOLEAN_REQUIRED');
  // Keep the existing production behavior: test checkout is unconditionally off in production.
  const testCheckoutEnabled = checkoutFlag === 'true' && env.NODE_ENV !== 'production';

  return {
    authSecret,
    databaseUrl,
    port,
    bindHost: rawBindHost,
    publicUrl,
    trustedProxy,
    testCheckoutEnabled,
    stripeTestSecretKey: env.STRIPE_TEST_SECRET_KEY,
    stripeTestWebhookSecret: env.STRIPE_TEST_WEBHOOK_SECRET,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET ?? '',
    mediaUrl: env.MEDIA_URL ?? `${publicUrl}/media`,
    intakeUrl: env.INTAKE_URL ?? `${publicUrl}/anfrage`,
  };
}
