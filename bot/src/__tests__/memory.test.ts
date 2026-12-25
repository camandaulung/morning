import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkRateLimit } from '../memory';

function fakeKv() {
  const store = new Map<string, { value: string; expires: number }>();
  return {
    get: async (k: string) => { const e = store.get(k); return e && e.expires > Date.now() ? e.value : null; },
    put: async (k: string, value: string, o: { expirationTtl: number }) => { store.set(k, { value, expires: Date.now() + o.expirationTtl * 1000 }); },
  } as unknown as KVNamespace;
}

describe('checkRateLimit (60 messages an hour)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-25T02:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('never blocks a steady user who stays under the hourly rate', async () => {
    const kv = fakeKv();
    for (let i = 0; i < 100; i++) {           // one message every 5 minutes, for 8 hours
      expect((await checkRateLimit(kv, 1)).ok).toBe(true);
      vi.advanceTimersByTime(5 * 60 * 1000);
    }
  });

  it('blocks the 61st message in an hour, for that user only', async () => {
    const kv = fakeKv();
    for (let i = 0; i < 60; i++) expect((await checkRateLimit(kv, 1)).ok).toBe(true);
    expect((await checkRateLimit(kv, 1)).ok).toBe(false);
    expect((await checkRateLimit(kv, 2)).ok).toBe(true);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect((await checkRateLimit(kv, 1)).ok).toBe(true);
  });
});
