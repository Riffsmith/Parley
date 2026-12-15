export type RateLimiter = {
  check: (key: string) => boolean;
};

/**
 * Small in-memory fixed-window limiter for authentication endpoints. State is
 * scoped to one API process, which matches the single-instance deployment.
 */
export function createRateLimiter(options: {
  max: number;
  windowMs: number;
}): RateLimiter {
  const hits = new Map<string, number[]>();
  const { max, windowMs } = options;

  return {
    check(key: string): boolean {
      const now = Date.now();
      const recent = (hits.get(key) ?? []).filter(
        (timestamp) => now - timestamp < windowMs,
      );
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 5000) {
        for (const [entryKey, timestamps] of hits) {
          if (timestamps.every((timestamp) => now - timestamp >= windowMs)) {
            hits.delete(entryKey);
          }
        }
      }
      return true;
    },
  };
}
