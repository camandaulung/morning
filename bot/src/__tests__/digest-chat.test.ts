import { describe, it, expect, vi, afterEach } from 'vitest';
import { cmdDigestHere } from '../digest-chat';
import { runCron } from '../cron-runner';
import type { Env } from '../types';

function setup() {
  const kv = new Map<string, string>();
  const env = {
    GH_REPO: 'o/r', GH_DISPATCH_TOKEN: 'tok', ALLOWED_CHAT_IDS: '111,222', SITE_BASE_URL: 'https://s.test',
    STATE: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } },
  } as unknown as Env;
  const fetchMock = vi.fn(async (_u: string, _i?: RequestInit) => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  const inputs = async (cron: string) => {
    fetchMock.mockClear();
    await runCron(env, cron, new Date('2026-10-26T02:00:00Z'));
    const call = fetchMock.mock.calls.find(([u]) => u.includes('morning.yml'));
    return JSON.parse(String(call?.[1]?.body)).inputs;
  };
  return { env, inputs };
}

afterEach(() => vi.unstubAllGlobals());

describe('/nhantin', () => {
  it('sends the morning run, and only that one, to the group', async () => {
    const { env, inputs } = setup();
    expect(await cmdDigestHere(env, -500, 222)).toContain('group này');
    expect((await inputs('0 2 * * *')).digest_chat).toBe('-500');
    expect(await inputs('0 15 * * *')).not.toHaveProperty('digest_chat');
  });
  it('in a private chat goes back to private messages', async () => {
    const { env, inputs } = setup();
    await cmdDigestHere(env, -500, 222);
    await cmdDigestHere(env, 111, 111);
    expect(await inputs('0 2 * * *')).not.toHaveProperty('digest_chat');
  });
  it('ignores anyone else', async () => {
    const { env, inputs } = setup();
    expect(await cmdDigestHere(env, -500, 999)).toContain('🔒');
    expect(await inputs('0 2 * * *')).not.toHaveProperty('digest_chat');
  });
});
