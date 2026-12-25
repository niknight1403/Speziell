/** Sprint 16: festes Zeitfenster im Arbeitsspeicher. Gilt je Serverprozess. */
export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { start: number; count: number }>();
  let nextSweep = -Infinity;
  const maxKeys = 10_000;
  return (key: string): boolean => {
    const time = now();
    if (time >= nextSweep) {
      nextSweep = time + windowMs;
      for (const [k, v] of hits) if (time - v.start >= windowMs) hits.delete(k);
    }
    const entry = hits.get(key);
    if (!entry || time - entry.start >= windowMs) {
      // Bound memory even if a flood supplies distinct keys in one window.
      if (!entry && hits.size >= maxKeys) return false;
      hits.set(key, { start: time, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}
