import { describe, it, expect, vi, afterEach } from 'vitest';
import { cmdEdit, cmdMerge } from '../repo-edit';
import type { Env } from '../types';

const env = { GH_REPO: 'o/r', GH_DISPATCH_TOKEN: 'tok', ALLOWED_CHAT_IDS: '111,222', TELEGRAM_WEBHOOK_SECRET: 's', STATE: { get: async () => null } } as unknown as Env;

function mockGithub(status = 204) {
  const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status }));
  vi.stubGlobal('fetch', f);
  return { f, inputs: () => JSON.parse(String(f.mock.calls[0][1].body)).inputs };
}

afterEach(() => vi.unstubAllGlobals());

describe('/sua', () => {
  it.each([111, 222])('starts edit.yml for whitelisted user %i', async id => {
    const gh = mockGithub();
    expect(await cmdEdit(env, id, id, ' đổi màu\nnút lưu')).toContain('Đã nhận');
    expect(gh.f.mock.calls[0][0]).toBe('https://api.github.com/repos/o/r/actions/workflows/edit.yml/dispatches');
    expect(gh.inputs()).toEqual({ action: 'edit', code: '', request: 'đổi màu\nnút lưu', chat_id: String(id), model: 'claude-opus-5-6', effort: 'medium', reply_key: expect.any(String) });
  });
  it('works in a group and replies there', async () => {
    const gh = mockGithub();
    await cmdEdit(env, -500, 222, 'x');
    expect(gh.inputs().chat_id).toBe('-500');
  });
  it('#code continues on that branch', async () => {
    const gh = mockGithub();
    await cmdEdit(env, 111, 111, ' #42 chữ to hơn');
    expect(gh.inputs()).toMatchObject({ code: '42', request: 'chữ to hơn' });
  });
  it.each(['', '  ', '#42'])('shows the syntax for %j', async text => {
    const gh = mockGithub();
    expect(await cmdEdit(env, 111, 111, text)).toContain('Cú pháp');
    expect(gh.f).not.toHaveBeenCalled();
  });
  it.each([[999, 999], [-500, 999]])('refuses chat %i user %i', async (chat, user) => {
    const gh = mockGithub();
    expect(await cmdEdit(env, chat, user, 'x')).toContain('🔒');
    expect(await cmdMerge(env, chat, user, '1')).toContain('🔒');
    expect(gh.f).not.toHaveBeenCalled();
  });
  it('reports a GitHub error', async () => {
    mockGithub(403);
    expect(await cmdEdit(env, 111, 111, 'x')).toContain('403');
  });
});

describe('/duyet', () => {
  it('accepts the code with or without #', async () => {
    const gh = mockGithub();
    await cmdMerge(env, 111, 111, '#42');
    expect(gh.inputs()).toMatchObject({ action: 'merge', code: '42' });
  });
  it.each(['', 'main', '1; rm'])('rejects %j', async arg => {
    const gh = mockGithub();
    expect(await cmdMerge(env, 111, 111, arg)).toContain('Cú pháp');
    expect(gh.f).not.toHaveBeenCalled();
  });
});
