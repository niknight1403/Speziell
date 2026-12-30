import { describe, expect, it } from 'vitest';
import { loginRateLimitKey } from '../src/auth/loginRateLimit.js';
import { createRateLimiter } from '../src/marketplace/rateLimiter.js';

describe('speicherbegrenzte Auth-Drosselung', () => {
  it('weist neue Schlüssel nach der Obergrenze ab und gibt Kapazität nach Ablauf frei', () => {
    let now = 10_000;
    const windowMs = 60_000;
    const allow = createRateLimiter(1, windowMs, () => now);

    for (let index = 0; index < 10_000; index += 1) {
      expect(allow(`synthetic-key-${index}`), `key ${index}`).toBe(true);
    }
    expect(allow('synthetic-overflow-key')).toBe(false);

    now += windowMs;
    expect(allow('synthetic-after-expiry')).toBe(true);
    expect(allow('synthetic-key-0')).toBe(true);
    expect(allow('synthetic-key-0')).toBe(false);
  });

  it('isoliert kombinierte IP-/E-Mail-Schlüssel und kollisionsgefährdete Trennzeichen', () => {
    let now = 20_000;
    const allow = createRateLimiter(1, 60_000, () => now);
    const key = loginRateLimitKey('203.0.113.10', 'person@example.invalid');
    const otherEmail = loginRateLimitKey('203.0.113.10', 'other@example.invalid');
    const otherIp = loginRateLimitKey('203.0.113.11', 'person@example.invalid');

    expect(allow(key)).toBe(true);
    expect(allow(key)).toBe(false);
    expect(allow(otherEmail)).toBe(true);
    expect(allow(otherIp)).toBe(true);
    expect(loginRateLimitKey('203.0.113.10:team', 'person@example.invalid'))
      .not.toBe(loginRateLimitKey('203.0.113.10', 'team:person@example.invalid'));

    now += 60_000;
    expect(allow(key)).toBe(true);
  });
});
