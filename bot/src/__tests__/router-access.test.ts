import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleUpdate } from '../router';
import type { Env } from '../types';

const env = {
  TELEGRAM_BOT_TOKEN: 'bot', TELEGRAM_WEBHOOK_SECRET: 's', BOT_USERNAME: 'ambitionvegetabot', ALLOWED_CHAT_IDS: '111,222', GH_REPO: 'o/r', GH_DISPATCH_TOKEN: 'tok',
  STATE: { get: async () => null, put: async () => {}, delete: async () => {} },
} as unknown as Env;

async function send(chat: number, from: number, text: string) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(String(url));
    return String(url).includes('github') ? new Response(null, { status: 204 }) : Response.json({ ok: true, result: {} });
  }));
  await handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: chat, type: 'x' }, from: { id: from }, text } }, env);
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe('who the bot answers', () => {
  it.each(['/sua đổi màu', '/sua@ambitionvegetabot đổi màu', '@ambitionvegetabot /sua đổi màu'])('whitelisted sender in a group: %s', async text => {
    expect((await send(-500, 222, text)).some(u => u.includes('edit.yml'))).toBe(true);
  });
  it('stays silent for other group members', async () => {
    expect(await send(-500, 999, '/sua đổi màu')).toEqual([]);
  });
  it('refuses a stranger in private without calling GitHub', async () => {
    const urls = await send(999, 999, '/sua x');
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('sendMessage');
  });
});
