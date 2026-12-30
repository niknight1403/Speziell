import { describe, expect, it } from 'vitest';
import { parseStartupConfig, STARTUP_CONFIG_TABLE } from '../src/config/startup.js';

const validEnv = () => ({
  AUTH_SECRET: 'a'.repeat(32),
  DATABASE_URL: 'postgresql://db.invalid/speziell',
});

function errorMessage(env: Record<string, string | undefined>): string {
  try {
    parseStartupConfig(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('Expected startup config to be rejected.');
}

describe('Startkonfiguration', () => {
  it('exports the deterministic security-critical configuration table', () => {
    expect(STARTUP_CONFIG_TABLE.map((item) => item.name)).toEqual([
      'AUTH_SECRET', 'DATABASE_URL', 'PORT', 'BIND_HOST', 'PUBLIC_URL',
      'RAILWAY_PUBLIC_DOMAIN', 'TRUST_PROXY_CIDRS', 'SPEZIELL_TEST_CHECKOUT',
    ]);
  });

  it('uses the existing production-safe defaults', () => {
    const config = parseStartupConfig(validEnv());
    expect(config).toMatchObject({
      port: 3000,
      bindHost: '0.0.0.0',
      publicUrl: 'http://localhost:3000',
      trustedProxy: false,
      testCheckoutEnabled: false,
      mediaUrl: 'http://localhost:3000/media',
      intakeUrl: 'http://localhost:3000/anfrage',
    });
  });

  it('validates required values without echoing secrets or the database URL', () => {
    const missingDatabase = validEnv();
    delete missingDatabase.DATABASE_URL;
    expect(errorMessage(missingDatabase)).toBe('STARTUP_CONFIG_INVALID:DATABASE_URL:REQUIRED_OR_WHITESPACE');

    const missingSecret = validEnv();
    delete missingSecret.AUTH_SECRET;
    expect(errorMessage(missingSecret)).toBe('STARTUP_CONFIG_INVALID:AUTH_SECRET:MISSING_OR_TOO_SHORT');

    const secretCanary = 'private-db-password-canary';
    const invalidDatabase = { ...validEnv(), DATABASE_URL: `mysql://user:${secretCanary}@db.invalid/speziell` };
    const message = errorMessage(invalidDatabase);
    expect(message).toBe('STARTUP_CONFIG_INVALID:DATABASE_URL:URL');
    expect(message).not.toContain(secretCanary);
    expect(message).not.toContain(invalidDatabase.DATABASE_URL);
    expect(errorMessage({ ...validEnv(), DATABASE_URL: 'postgres:missing-host' }))
      .toBe('STARTUP_CONFIG_INVALID:DATABASE_URL:URL');
    expect(parseStartupConfig({
      ...validEnv(),
      DATABASE_URL: 'postgresql:///speziell?host=%2Fvar%2Frun%2Fpostgresql',
    }).databaseUrl).toContain('host=%2Fvar%2Frun%2Fpostgresql');
  });

  it('rejects short authentication secrets', () => {
    expect(errorMessage({ ...validEnv(), AUTH_SECRET: 'short' }))
      .toBe('STARTUP_CONFIG_INVALID:AUTH_SECRET:MISSING_OR_TOO_SHORT');
  });

  it.each(['0', '65536', '3000x', ''])('rejects an invalid port value %j', (PORT) => {
    expect(errorMessage({ ...validEnv(), PORT })).toMatch(/^STARTUP_CONFIG_INVALID:PORT:/);
  });

  it('rejects unapproved bind hosts and malformed public URLs without exposing values', () => {
    expect(errorMessage({ ...validEnv(), BIND_HOST: '::' }))
      .toBe('STARTUP_CONFIG_INVALID:BIND_HOST:NOT_ALLOWED');
    const publicSecret = 'url-password-canary';
    const message = errorMessage({ ...validEnv(), PUBLIC_URL: `https://user:${publicSecret}@example.invalid` });
    expect(message).toBe('STARTUP_CONFIG_INVALID:PUBLIC_URL:URL');
    expect(message).not.toContain(publicSecret);
  });

  it('rejects invalid proxy CIDRs and non-boolean checkout flags', () => {
    const proxyMessage = errorMessage({ ...validEnv(), TRUST_PROXY_CIDRS: '192.168.1.1/99' });
    expect(proxyMessage).toMatch(/TRUST_PROXY_CIDRS/);
    expect(proxyMessage).not.toContain('192.168.1.1/99');
    expect(errorMessage({ ...validEnv(), SPEZIELL_TEST_CHECKOUT: 'yes' }))
      .toBe('STARTUP_CONFIG_INVALID:SPEZIELL_TEST_CHECKOUT:BOOLEAN_REQUIRED');
  });

  it('keeps explicit PUBLIC_URL precedence and existing production checkout suppression deterministic', () => {
    const config = parseStartupConfig({
      ...validEnv(),
      PUBLIC_URL: 'https://custom.example.invalid',
      RAILWAY_PUBLIC_DOMAIN: 'https://generated.example.invalid/path',
      SPEZIELL_TEST_CHECKOUT: 'true',
      NODE_ENV: 'production',
    });
    expect(config.publicUrl).toBe('https://custom.example.invalid');
    expect(config.testCheckoutEnabled).toBe(false);
  });

  it('accepts a Railway hostname only as the HTTPS fallback', () => {
    const config = parseStartupConfig({ ...validEnv(), RAILWAY_PUBLIC_DOMAIN: 'speziell.example.invalid' });
    expect(config.publicUrl).toBe('https://speziell.example.invalid');
    expect(errorMessage({ ...validEnv(), RAILWAY_PUBLIC_DOMAIN: 'https://speziell.example.invalid' }))
      .toBe('STARTUP_CONFIG_INVALID:RAILWAY_PUBLIC_DOMAIN:HOSTNAME_REQUIRED');
  });
});
