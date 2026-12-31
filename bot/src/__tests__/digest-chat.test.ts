import { describe, it, expect, vi, afterEach } from 'vitest';
import worker from '../index';
import { cmdDigestHere } from '../digest-chat';
import { alertOwner } from '../cron-runner';
import { handleUpdate } from '../router';
import type { Env } from '../types';

function setup() {
  const kv = new Map<string, string>();
  const env = {
    TELEGRAM_BOT_TOKEN: 'bot', TELEGRAM_WEBHOOK_SECRET: 's', GEMINI_API_KEY: 'g', OPENAI_API_KEY: 'o',
    ALLOWED_CHAT_IDS: '111,222', SITE_BASE_URL: 'https://s.test',
    STATE: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } },
  } as unknown as Env;
  const ask = async (secret = 's') => {
    const r = await worker.fetch(new Request('https://w.test/digest-chat', { headers: { 'X-Telegram-Bot-Api-Secret-Token': secret } }), env, {} as ExecutionContext);
    return [r.status, await r.text()];
  };
  return { env, ask };
}

afterEach(() => vi.unstubAllGlobals());

describe('/nhantin', () => {
  it('makes the group the digest chat; a private chat resets it', async () => {
    const { env, ask } = setup();
    expect(await ask()).toEqual([200, '']);
    expect(await cmdDigestHere(env, -500, 222)).toContain('group này');
    expect(await ask()).toEqual([200, '-500']);
    await cmdDigestHere(env, 111, 111);
    expect(await ask()).toEqual([200, '']);
  });
  it('ignores anyone else', async () => {
    const { env, ask } = setup();
    expect(await cmdDigestHere(env, -500, 999)).toContain('🔒');
    expect(await ask()).toEqual([200, '']);
  });
  it('the endpoint needs the secret', async () => {
    const { env, ask } = setup();
    await cmdDigestHere(env, -500, 222);
    expect(await ask('wrong')).toEqual([403, 'forbidden']);
  });
  it('follows the group when it becomes a supergroup', async () => {
    const { env, ask } = setup();
    await cmdDigestHere(env, -500, 222);
    const migrate = (from: number, to: number) => handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: from, type: 'group' }, migrate_to_chat_id: to } }, env);
    await migrate(-7, -1007);
    expect(await ask()).toEqual([200, '-500']);
    await migrate(-500, -100500);
    expect(await ask()).toEqual([200, '-100500']);
  });
});

describe('cron alerts', () => {
  it.each([[true, ['-500']], [false, ['-500', '111']]])('group reachable: %s', async (ok, chats) => {
    const { env } = setup();
    await cmdDigestHere(env, -500, 222);
    const f = vi.fn(async (_u: string, _i: RequestInit) => Response.json(ok ? { ok, result: {} } : { ok, description: 'kicked' }));
    vi.stubGlobal('fetch', f);
    await alertOwner(env, ['x']);
    expect(f.mock.calls.map(c => JSON.parse(String(c[1].body)).chat_id)).toEqual(chats);
  });
});
