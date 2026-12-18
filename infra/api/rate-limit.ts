export const TRIVIAL_PINS = new Set(['0000', '1234', '1111', '2580', '4321', '4829']);

const MAX_BUCKETS = 2000;

export function createBoundedRateLimiter(windowMs: number, maxAttempts: number) {
  const buckets = new Map<string, number[]>();

  function purgeExpired(now: number): void {
    if (buckets.size <= MAX_BUCKETS) return;
    for (const [k, list] of buckets.entries()) {
      const fresh = list.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) buckets.delete(k);
      else buckets.set(k, fresh);
    }
    while (buckets.size > MAX_BUCKETS) {
      const firstKey = buckets.keys().next().value;
      if (firstKey === undefined) break;
      buckets.delete(firstKey);
    }
  }

  return {
    isThrottled(key: string): boolean {
      const now = Date.now();
      const entries = (buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
      if (entries.length === 0) buckets.delete(key);
      else buckets.set(key, entries);
      return entries.length >= maxAttempts;
    },
    record(key: string): void {
      const now = Date.now();
      purgeExpired(now);
      const entries = (buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
      entries.push(now);
      buckets.set(key, entries);
    },
    clear(key: string): void {
      buckets.delete(key);
    },
    size(): number {
      return buckets.size;
    },
  };
}
