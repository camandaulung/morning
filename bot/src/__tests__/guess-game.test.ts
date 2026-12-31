import { describe, it, expect, vi, afterEach } from 'vitest';
import { cmdGuess } from '../guess-game';
import { cmdHelp } from '../commands';
import { routeCommand } from '../handlers/command-router';
import type { Env } from '../types';

const KEY = 'game:guess:111';

function setup(game?: { target: number; tries: number }) {
  const kv = new Map<string, string>(game ? [[KEY, JSON.stringify(game)]] : []);
  const put = vi.fn(async (k: string, v: string, _opts?: { expirationTtl?: number }) => { kv.set(k, v); });
  const env = {
    SITE_BASE_URL: 'https://s.test',
    STATE: { get: async (k: string) => kv.get(k) ?? null, put, delete: async (k: string) => { kv.delete(k); } },
  } as unknown as Env;
  const saved = (key = KEY) => JSON.parse(kv.get(key) ?? 'null');
  return { env, kv, put, saved };
}

const random = (n: number) => vi.spyOn(Math, 'random').mockReturnValue(n);

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('/doan', () => {
  it.each([[0, 1], [0.4, 4], [0.9999, 9]])('starts a game (random %s → %s) that expires after a day', async (r, target) => {
    random(r);
    const { env, put, saved } = setup();
    const reply = await cmdGuess(env, 111, '');
    expect(reply).toContain('Em vừa nghĩ ra một số từ 1 đến 9,');
    expect(reply).toMatch(/\/doan 5$/m);
    expect(reply).toContain('/doan thua');
    expect(saved()).toEqual({ target, tries: 0 });
    expect(put.mock.calls[0][2]).toEqual({ expirationTtl: 86400 });
  });

  it('/doan again keeps the number and does not reveal it', async () => {
    const { env, saved } = setup({ target: 4, tries: 3 });
    random(0.9);
    const reply = await cmdGuess(env, 111, '');
    expect(reply).toContain('3 lượt');
    expect(reply).not.toContain('4');
    expect(saved()).toEqual({ target: 4, tries: 3 });
  });

  it('/doan replaces an old game whose number is out of range', async () => {
    const { env, saved } = setup({ target: 42, tries: 3 });
    expect(await cmdGuess(env, 111, '')).toContain('Em vừa nghĩ ra một số');
    const game = saved();
    expect(game.tries).toBe(0);
    expect(game.target).toBeGreaterThanOrEqual(1);
    expect(game.target).toBeLessThanOrEqual(9);
  });

  it.each([['2', 'lớn hơn'], ['8', 'nhỏ hơn']])('guess %s: the number is %s', async (arg, hint) => {
    const { env, saved } = setup({ target: 4, tries: 1 });
    const reply = await cmdGuess(env, 111, arg);
    expect(reply).toContain(hint);
    expect(reply).toContain('2 lượt');
    expect(reply).not.toContain('4');
    expect(saved()).toEqual({ target: 4, tries: 2 });
  });

  it('a guess without a game starts one and counts', async () => {
    random(0.4);
    const { env, saved } = setup();
    expect(await cmdGuess(env, 111, '5')).toContain('nhỏ hơn');
    expect(saved()).toEqual({ target: 4, tries: 1 });
  });

  it.each([
    [1, 'rất giỏi'], [2, 'rất giỏi'], [3, 'Phong độ ổn'], [4, 'Phong độ ổn'], [5, 'cá mặn đau lưng'],
  ])('a hit on try %s ends the game: %s', async (tries, rank) => {
    const { env, kv } = setup({ target: 7, tries: tries - 1 });
    const reply = await cmdGuess(env, 111, '7');
    expect(reply).toContain('Chúc mừng');
    expect(reply).toContain('<b>7</b>');
    expect(reply).toContain(`${tries} lượt`);
    expect(reply).toContain(rank);
    expect(kv.has(KEY)).toBe(false);
  });

  it('/doan thua shows the answer and ends the game', async () => {
    const { env, kv } = setup({ target: 4, tries: 2 });
    expect(await cmdGuess(env, 111, 'THUA')).toContain('<b>4</b>');
    expect(kv.has(KEY)).toBe(false);
  });

  it('/doan thua without a game invites to start one', async () => {
    const { env, kv } = setup();
    expect(await cmdGuess(env, 111, 'thua')).toContain('gõ /doan để bắt đầu');
    expect(kv.size).toBe(0);
  });

  it.each(['abc', '4.5', '0', '10', '-5', '1e1', '5 6'])('rejects %s without counting or starting a game', async arg => {
    const running = setup({ target: 4, tries: 2 });
    expect(await cmdGuess(running.env, 111, arg)).toContain('chỉ nhận số nguyên từ 1 đến 9 ạ');
    expect(running.saved()).toEqual({ target: 4, tries: 2 });
    const empty = setup();
    await cmdGuess(empty.env, 111, arg);
    expect(empty.kv.size).toBe(0);
  });

  it('two chats have separate games', async () => {
    const { env, saved } = setup({ target: 4, tries: 2 });
    random(0.2);
    await cmdGuess(env, -5, '5');
    expect(saved('game:guess:-5')).toEqual({ target: 2, tries: 1 });
    expect(saved()).toEqual({ target: 4, tries: 2 });
  });

  it('is routed as a command and listed in /help', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ok: true, result: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { env } = setup({ target: 4, tries: 0 });
    await routeCommand('/doan 5', { message_id: 1, date: 0, chat: { id: 111, type: 'private' } }, 111, env, 'bot');
    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain('nhỏ hơn');
    expect(cmdHelp(env)).toMatch(/\/doan — chơi đoán số từ 1 đến 9$/m);
  });
});
