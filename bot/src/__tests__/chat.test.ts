import { describe, it, expect, vi, afterEach } from 'vitest';
import worker from '../index';
import { handleUpdate } from '../router';
import { isAddressed } from '../addressed';
import { makeReplyKey } from '../reply-key';
import { resetDigestMemo } from '../digest';
import type { Env } from '../types';
import type { TgMessage } from '../telegram-types';

const BOT = 'ambitionvegetabot';

function setup(github = 204) {
  const kv = new Map<string, string>(), meta = new Map<string, unknown>();
  const env = {
    TELEGRAM_BOT_TOKEN: 'bot', TELEGRAM_WEBHOOK_SECRET: 's', OPENAI_API_KEY: 'o', BOT_USERNAME: BOT,
    ALLOWED_CHAT_IDS: '111,222', SITE_BASE_URL: 'https://s.test', GH_REPO: 'o/r', GH_DISPATCH_TOKEN: 'tok',
    STATE: {
      get: async (k: string, type?: string) => { const v = kv.get(k) ?? null; return v && type === 'json' ? JSON.parse(v) : v; },
      put: async (k: string, v: string, o?: { metadata?: unknown }) => { kv.set(k, v); if (o?.metadata) meta.set(k, o.metadata); },
      list: async ({ prefix }: { prefix: string }) => ({ keys: [...kv.keys()].filter(k => k.startsWith(prefix)).sort().map(name => ({ name, metadata: meta.get(name) })), list_complete: true }),
      delete: async (k: string) => { kv.delete(k); },
    },
  } as unknown as Env;
  const calls: { url: string; body: any }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (String(url).includes('github')) return new Response(null, { status: github });
    return String(url).startsWith('https://s.test') ? Response.json([]) : Response.json({ ok: true, result: {} });
  }));
  const say = (chat: number, from: number, m: Partial<TgMessage>) =>
    handleUpdate({ update_id: 1, message: { message_id: 7, date: 0, chat: { id: chat, type: 'x' }, from: { id: from, first_name: 'An' }, ...m } }, env);
  const run = () => calls.find(c => c.url.includes('chat.yml'))?.body.inputs;
  const reply = async (body: { chat_id: string; user_id?: string; [k: string]: unknown }, key?: string) => worker.fetch(new Request('https://w.test/chat-reply', {
    method: 'POST', body: JSON.stringify({ reply_key: key ?? await makeReplyKey(env, body.chat_id, body.user_id ?? ''), ...body }),
  }), env, {} as ExecutionContext);
  const tap = (from: number, data: string) => handleUpdate({ update_id: 2, callback_query: {
    id: 'cb', from: { id: from }, data, message: { message_id: 9, date: 0, chat: { id: -5, type: 'group' } } } }, env);
  return { env, kv, calls, say, run, reply, tap };
}

afterEach(() => { vi.unstubAllGlobals(); resetDigestMemo(); });

const msg = (text: string, extra: Partial<TgMessage> = {}): TgMessage => ({ message_id: 1, date: 0, chat: { id: -5, type: 'group' }, text, ...extra });

describe('called in a group', () => {
  it.each([
    'Tối nay ăn j cá?', 'tối nay ăn gì hả cá', 'giờ sao cá', 'thôi cá nói coi', 'ăn gì giờ cá, đói quá', 'con cá ơi',
    'cá ơi hôm nay có gì', 'Cá, tóm tắt đi', 'cá', 'ê cá coi giúp', 'hôm nay có gì cá ơi', 'CÁ MẶN đâu rồi', 'nhờ caman xem', 'Caman?',
    `@${BOT} chào`, `hỏi @${BOT} thử`, '/digest', `/digest@${BOT}`, 'cá ơi tin gì'.normalize('NFD'),
  ])('yes: %s', t => expect(isAddressed(msg(t), BOT)).toBe(true));
  it.each([
    'mua cá về kho', 'hay ăn cá', 'nhà có cá không', 'tính cách cá nhân', 'chiều nay cá lóc nướng', 'tôm với cá',
    'tối nay ăn cá không', 'các bạn ơi', 'cả nhà ơi', 'cá nhân tui thấy ổn', 'cá độ là xấu', 'camant', 'ca làm tối nay', '/digest@otherbot', 'ok',
  ])('no: %s', t => expect(isAddressed(msg(t), BOT)).toBe(false));
  it('a reply to the bot counts, a reply to a person does not', () => {
    const to = (username: string) => msg('còn tin nào nữa', { reply_to_message: msg('x', { from: { id: 1, username } }) });
    expect(isAddressed(to(BOT), BOT)).toBe(true);
    expect(isAddressed(to('ai_do'), BOT)).toBe(false);
  });
  it.each([[{}], [{ text: 'tối nay ăn cá không' }], [{ photo: [] }]])('sends nothing at all for %j', async m => {
    const { say, calls } = setup();
    await say(-5, 111, m);
    expect(calls).toEqual([]);
  });
});

describe('chat goes to Claude Code', () => {
  it('starts chat.yml with the /model setting and reacts', async () => {
    const { say, run, calls } = setup();
    await say(-5, 222, { text: `@${BOT} hôm nay có gì` });
    expect(run()).toMatchObject({ question: '(từ chị Mèo) hôm nay có gì', chat_id: '-5', message_id: '7', photo: '', model: 'claude-opus-5-6', effort: 'medium' });
    expect(run().prompt).toContain('(từ chị Mèo)\nhôm nay có gì');
    expect(calls.some(c => c.url.includes('setMessageReaction'))).toBe(true);
    expect(calls.some(c => c.url.includes('sendMessage'))).toBe(false);
  });
  it('the question carries the sender name for the history, the prompt names them once', async () => {
    const { say, run, reply, calls } = setup();
    await say(-5, 222, { text: `@${BOT} hôm nay có gì` });
    const { question, prompt } = run();
    expect(question).toBe('(từ chị Mèo) hôm nay có gì');
    expect(prompt).toContain('TIN NHẮN CẦN TRẢ LỜI (từ chị Mèo)\nhôm nay có gì');
    expect(prompt.split('(từ chị Mèo)')).toHaveLength(2);
    await reply({ chat_id: '-5', question, reply: 'dạ' });
    calls.length = 0;
    await say(-5, 222, { text: 'cá ơi kể tiếp' });
    expect(run().prompt).toContain('Người dùng: (từ chị Mèo) hôm nay có gì\n\nCaman: dạ');
  });
  it('is called by the house name even with no Telegram name', async () => {
    const { say, run } = setup();
    await say(-5, 222, { text: `@${BOT} hôm nay có gì`, from: { id: 222 } });
    expect(run().question).toBe('(từ chị Mèo) hôm nay có gì');
    expect(run().prompt).toContain('TIN NHẮN CẦN TRẢ LỜI (từ chị Mèo)\nhôm nay có gì');
  });
  it('in private needs no name; the largest photo goes along', async () => {
    const { say, run } = setup();
    const size = (file_id: string) => ({ file_id, file_unique_id: file_id, width: 1, height: 1 });
    await say(111, 111, { photo: [size('small'), size('big')] });
    expect(run()).toMatchObject({ photo: 'big', chat_id: '111' });
  });
  it('/img is a chat request, with the photo it points at', async () => {
    const { say, run } = setup();
    await say(-5, 111, { text: '/img thêm nón', reply_to_message: msg('', { photo: [{ file_id: 'p', file_unique_id: 'p', width: 1, height: 1 }] }) });
    expect(run()).toMatchObject({ question: '(từ anh Red) Vẽ ảnh: thêm nón', photo: 'p', user_id: '111' });
  });
  it.each([['/help', 'Caman'], ['/img', 'Cú pháp'], ['/model', 'Opus 5.6'], ['/xyz', '/xyz']])('%s is answered by the Worker itself', async (text, part) => {
    const { say, run, calls } = setup();
    await say(111, 111, { text });
    expect(calls.find(c => c.url.includes('sendMessage'))?.body.text).toContain(part);
    expect(run()).toBeUndefined();
  });
  it('sees the message the user points at', async () => {
    const { say, run } = setup();
    await say(-5, 111, { text: `@${BOT}`, reply_to_message: msg('https://x.vn/bai') });
    expect(run().prompt).toContain('https://x.vn/bai');
  });
  it('says so when GitHub refuses', async () => {
    const { say, calls } = setup(401);
    await say(111, 111, { text: 'chào' });
    expect(calls.find(c => c.url.includes('sendMessage'))?.body.text).toContain('401');
    expect(calls.some(c => c.url.includes('setMessageReaction'))).toBe(false);
  });
  it('stays under the GitHub input limit with a full history', async () => {
    const { say, run, kv } = setup();
    kv.set('chat:111', JSON.stringify(Array.from({ length: 12 }, () => ({ role: 'assistant', text: 'ạ'.repeat(9000) }))));
    await say(111, 111, { text: 'ạ'.repeat(4096), reply_to_message: msg('ạ'.repeat(4096)) });
    expect(JSON.stringify(run()).length).toBeLessThan(65535);
  });
});

describe('/chat-reply', () => {
  it('sends the answer as a reply and remembers it for that chat', async () => {
    const { reply, say, run, calls } = setup();
    expect((await reply({ chat_id: '-5', message_id: '7', question: 'hỏi A', reply: 'đáp B' })).status).toBe(200);
    expect(calls[0].body).toMatchObject({ chat_id: '-5', text: 'đáp B', reply_parameters: { message_id: 7 } });
    await say(-5, 222, { text: 'cá ơi kể tiếp' });
    expect(run().prompt).toContain('Người dùng: hỏi A\n\nCaman: đáp B');
  });
  it('swaps the 👀, opens a poll, and the next prompt knows the notes', async () => {
    const { reply, say, run, calls } = setup();
    await reply({ chat_id: '-5', message_id: '7', question: 'q', reply: 'dạ', react: '🫡', poll: { question: 'Ăn gì', options: ['Phở', 'Bún'] }, note_add: ['ghét hành'] });
    expect(calls.find(c => c.url.includes('setMessageReaction'))?.body.reaction).toEqual([{ type: 'emoji', emoji: '🫡' }]);
    expect(calls.find(c => c.url.includes('sendPoll'))?.body.options).toEqual([{ text: 'Phở' }, { text: 'Bún' }]);
    await say(-5, 222, { text: 'cá ơi' });
    expect(run().prompt).toContain('ghét hành');
  });
  it('a private chat never shows up in the group', async () => {
    const { reply, say, run } = setup();
    await reply({ chat_id: '111', question: 'chuyện riêng', reply: 'dạ' });
    await say(-5, 111, { text: 'cá ơi kể tiếp' });
    expect(run().prompt).not.toContain('chuyện riêng');
  });
  it.each([['222', true], ['999', false]])('an edit asked by user %s starts edit.yml: %s', async (user_id, starts) => {
    const { reply, calls } = setup();
    await reply({ chat_id: '-5', user_id, question: 'đổi màu', reply: 'dạ', edit: 'đổi màu nút sang xanh' });
    const edit = calls.find(c => c.url.includes('edit.yml'));
    expect(!!edit).toBe(starts);
    if (starts) expect(edit?.body.inputs).toMatchObject({ action: 'edit', request: 'đổi màu nút sang xanh', chat_id: '-5' });
  });
  it('needs a fresh key made for that chat and user', async () => {
    const { env, reply, calls } = setup();
    const r = { chat_id: '-5', user_id: '222', question: 'q', reply: 'r' };
    for (const key of ['', 'wrong', `${Date.now() + 1000}.00`, await makeReplyKey(env, '-6', '222'), await makeReplyKey(env, '-5', '111'), await makeReplyKey(env, '-5', '222', Date.now() - 3 * 3600_000)]) {
      expect((await reply(r, key)).status).toBe(403);
    }
    expect(calls).toEqual([]);
  });
});

describe('listening in the family group', () => {
  const talk = async () => {
    const t = setup();
    t.kv.set('digest_chat', '-5');
    await t.say(-5, 111, { message_id: 1, text: 'mai qua ngoại ăn giỗ nha' });
    await t.say(-5, 222, { message_id: 2, text: 'ừa để tui mua trái cây' });
    return t;
  };
  it('says nothing, and knows the talk when called', async () => {
    const { say, run, calls } = await talk();
    expect(calls).toEqual([]);
    await say(-5, 111, { message_id: 3, text: 'cá ơi mua gì giờ' });
    expect(run().prompt).toMatch(/anh Red: mai qua ngoại ăn giỗ nha\n.*chị Mèo: ừa để tui mua trái cây/);
  });
  it('keeps nothing from strangers, other groups, or private chats', async () => {
    const { say, kv } = await talk();
    await say(-5, 999, { message_id: 4, text: 'người lạ nói chuyện' });
    await say(-6, 111, { message_id: 5, text: 'chuyện ở group khác' });
    expect([...kv.keys()].filter(k => k.startsWith('heard:'))).toHaveLength(2);
    await say(111, 111, { message_id: 6, text: 'kể nghe coi' });
  });
  it('the talk does not reach a private chat', async () => {
    const { say, run } = await talk();
    await say(111, 111, { text: 'kể nghe coi' });
    expect(run().prompt).not.toContain('ngoại');
  });
  it('an edit replaces the line; only the newest talk that fits is sent', async () => {
    const { say, run } = await talk();
    await say(-5, 111, { message_id: 1, text: 'mốt mới qua ngoại' });
    for (let i = 10; i < 60; i++) await say(-5, 111, { message_id: i, text: `${i} ${'ạ'.repeat(240)}` });
    await say(-5, 111, { message_id: 99, text: 'cá ơi' });
    const p = run().prompt as string;
    expect(p).not.toContain('ăn giỗ');
    expect(p).toContain('59 ạ');
    expect(p).not.toContain('anh Red: 10 ạ');
  });
  it('/nghe stops and erases, then resumes; /clear erases too', async () => {
    const { say, kv } = await talk();
    const heard = () => [...kv.keys()].filter(k => k.startsWith('heard:')).length;
    await say(-5, 111, { text: '/nghe' });
    await say(-5, 111, { message_id: 8, text: 'chuyện bí mật' });
    expect(heard()).toBe(0);
    await say(-5, 111, { text: '/nghe' });
    await say(-5, 111, { message_id: 9, text: 'chuyện thường ngày' });
    expect(heard()).toBe(1);
    await say(-5, 111, { text: '/clear' });
    expect(heard()).toBe(0);
  });
});

describe('/repo', () => {
  const runs = (calls: { url: string; body: any }[]) => calls.filter(c => c.url.includes('/dispatches'));
  it('shows a button per repo; a tap switches chat, /sua and /duyet to the private runner', async () => {
    const { say, tap, calls } = setup();
    await say(-5, 111, { text: '/repo' });
    expect(calls.at(-1)?.body.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data)).toEqual(['repo:morning', 'repo:badminton', 'repo:caman']);
    await tap(222, 'repo:badminton');
    await say(-5, 111, { text: 'cá ơi xem code' });
    await say(-5, 111, { text: '/sua chữ to hơn' });
    await say(-5, 111, { text: '/duyet 42' });
    expect(runs(calls).every(c => c.url.includes('/camandaulung/caman/actions/workflows/run.yml/'))).toBe(true);
    expect(runs(calls).map(c => c.body.inputs)).toMatchObject([
      { action: 'chat', target: 'camandaulung/zbadminton', key: 'badminton' }, { action: 'edit', request: 'chữ to hơn' }, { action: 'merge', code: '42' },
    ]);
  });
  it('is kept per chat, and strangers cannot tap', async () => {
    const { say, tap, calls } = setup();
    await tap(999, 'repo:badminton');
    await say(-5, 111, { text: '/sua a' });
    await say(-5, 111, { text: '/repo badminton' });
    await say(111, 111, { text: '/sua b' });
    expect(runs(calls).every(c => c.url.includes('/o/r/actions/workflows/edit.yml/'))).toBe(true);
  });
  it('a command from the result message works after switching repo', async () => {
    const { say, calls } = setup();
    await say(-5, 111, { text: '/duyet badminton 42' });
    await say(-5, 111, { text: '/sua badminton #42 to hơn' });
    await say(-5, 111, { text: '/sua morning card to hơn' });
    expect(runs(calls).map(c => [c.url.includes('/caman/'), c.body.inputs.code, c.body.inputs.request])).toEqual([[true, '42', ''], [true, '42', 'to hơn'], [false, '', 'morning card to hơn']]);
  });
  it('an edit from chat goes to the repo that chat was about', async () => {
    const { reply, calls } = setup();
    await reply({ chat_id: '-5', user_id: '222', question: 'q', reply: 'dạ', edit: 'x', repo: 'badminton' });
    expect(runs(calls)[0].body.inputs).toMatchObject({ action: 'edit', target: 'camandaulung/zbadminton' });
  });
  it('says what is missing while the runner repo is not set up', async () => {
    const { say, calls } = setup(404);
    await say(-5, 111, { text: '/repo caman' });
    await say(-5, 111, { text: '/sua x' });
    expect(calls.at(-1)?.body.text).toContain('chưa nối xong');
  });
});
