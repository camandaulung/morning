import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { applyHome, cmdHome, getNotes, getReminders, homeText, moveHome, nextTime, onReminderButton, REPEATS, runReminders } from '../home';
import worker from '../index';
import type { Env } from '../types';

const at = (s: string) => Date.parse(`${s}:00+07:00`);
const NOW = at('2027-01-02T10:00'); // Saturday

function setup() {
  const kv = new Map<string, string>();
  const env = {
    TELEGRAM_BOT_TOKEN: 'bot', ALLOWED_CHAT_IDS: '111,222',
    STATE: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); } },
  } as unknown as Env;
  const sent: { method: string; body: any }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ method: url.split('/').pop()!, body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true, result: {} });
  }));
  const remind = (when: string, repeat = 'once', chat = '-5') => applyHome(env, chat, { remind_add: [{ at: when, text: 'đổ rác', repeat }] }, NOW);
  return { env, sent, remind };
}
afterEach(() => vi.unstubAllGlobals());

describe('notes', () => {
  it('are kept per chat and removed by id', async () => {
    const { env } = setup();
    await applyHome(env, '-5', { note_add: ['mua sữa', 'sinh nhật mẹ 3/5'] });
    await applyHome(env, '-5', { note_remove: [1], note_add: ['mua trứng'] });
    expect((await getNotes(env, '-5')).map(n => n.text)).toEqual(['sinh nhật mẹ 3/5', 'mua trứng']);
    expect(await homeText(env, '-5')).toContain('[2] sinh nhật mẹ 3/5');
    expect(await homeText(env, '111')).toBe('');
    expect(await cmdHome(env, 111)).toContain('trắng tinh');
  });
  it('a full book keeps what it has and says so', async () => {
    const { env } = setup();
    await applyHome(env, '-5', { note_add: Array(60).fill('x') });
    expect((await applyHome(env, '-5', { note_add: ['y'] }))[0]).toContain('đầy');
    expect(await getNotes(env, '-5')).toHaveLength(60);
  });
});

describe('reminders', () => {
  it('fire once, in their minute, with buttons', async () => {
    const { env, sent, remind } = setup();
    expect(await remind('2027-01-02T20:00')).toEqual(['⏰ 20:00 T7 2/1/2027: đổ rác']);
    await runReminders(env, at('2027-01-02T19:59'));
    expect(sent).toHaveLength(0);
    await runReminders(env, at('2027-01-02T20:00') + 900);
    await runReminders(env, at('2027-01-02T20:01'));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ chat_id: '-5', text: '🔔 đổ rác' });
    expect(sent[0].body.reply_markup.inline_keyboard[0]).toHaveLength(3);
    expect(await getReminders(env, '-5')).toEqual([]);
  });
  it('a stale list a minute later does not send twice; a missed tick is caught up', async () => {
    const { env, sent, remind } = setup();
    await remind('2027-01-02T20:00');
    await runReminders(env, at('2027-01-02T20:01'));
    expect(sent).toHaveLength(0);
    await runReminders(env, at('2027-01-02T20:05'));
    expect(sent).toHaveLength(1);
  });
  it.each([
    ['daily', '2027-01-02T20:00', '2027-01-03T20:00'], ['weekdays', '2027-01-08T08:00', '2027-01-11T08:00'],
    ['weekly', '2027-01-02T20:00', '2027-01-09T20:00'], ['monthly', '2027-01-31T06:00', '2027-02-28T06:00'],
    ['yearly', '2028-02-29T06:00', '2029-02-28T06:00'],
  ] as const)('%s comes back', (repeat, from, to) => {
    expect(nextTime({ at: at(from), repeat, day: Number(from.slice(8, 10)) }, at(from))).toBe(at(to));
  });
  it('day 31 returns after a short month', () => {
    expect(nextTime({ at: at('2027-02-28T06:00'), repeat: 'monthly', day: 31 }, at('2027-02-28T06:00'))).toBe(at('2027-03-31T06:00'));
  });
  it('a time just past goes out soon, an old or broken one is refused, a past daily one starts tomorrow', async () => {
    const { remind } = setup();
    expect((await remind('2027-01-02T09:59'))[0]).toContain('10:02');
    expect((await remind('2027-01-01T20:00'))[0]).toContain('giờ đã qua');
    expect((await remind('tối nay'))[0]).toContain('giờ đã qua');
    expect((await remind('2027-01-02T07:00', 'daily'))[0]).toContain('07:00 CN 3/1');
  });
  it('a chat can only cancel its own', async () => {
    const { env, remind } = setup();
    await remind('2027-01-02T20:00');
    await applyHome(env, '111', { remind_remove: [1] });
    expect(await getReminders(env, '-5')).toHaveLength(1);
    await applyHome(env, '-5', { remind_remove: [1] });
    expect(await getReminders(env, '-5')).toHaveLength(0);
  });
  it('Done and Snooze work, for the two users only', async () => {
    const { env, sent } = setup();
    const tap = (from: number, data: string) => onReminderButton(env, { id: 'c', from: { id: from, first_name: 'An' }, data, message: { message_id: 9, date: 0, chat: { id: -5, type: 'group' }, text: '🔔 đổ <rác>' } }, NOW);
    await tap(999, 'rem:10');
    expect(await getReminders(env, '-5')).toHaveLength(0);
    await tap(222, 'rem:10');
    expect((await getReminders(env, '-5'))[0]).toMatchObject({ at: NOW + 600_000, text: 'đổ <rác>' });
    await tap(222, 'rem:done');
    expect(sent.at(-1)).toMatchObject({ method: 'editMessageText', body: { text: '✅ <s>đổ &lt;rác&gt;</s> (chị Mèo)' } });
  });
  it('the minute cron sends reminders and never starts a digest', async () => {
    const { env, sent, remind } = setup();
    await remind('2027-01-02T20:00');
    const jobs: Promise<unknown>[] = [];
    await worker.scheduled({ cron: '* * * * *', scheduledTime: at('2027-01-02T20:00') } as ScheduledEvent, env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as unknown as ExecutionContext);
    await Promise.all(jobs);
    expect(sent.map(s => s.method)).toEqual(['sendMessage']);
    expect(readFileSync('wrangler.toml', 'utf8')).toContain('"* * * * *"');
  });
  it('follow a group to its new id', async () => {
    const { env, remind } = setup();
    await remind('2027-01-02T20:00');
    await applyHome(env, '-5', { note_add: ['x'] });
    await moveHome(env, -5, -1005);
    expect([(await getReminders(env, '-1005')).length, (await getNotes(env, '-1005')).length]).toEqual([1, 1]);
  });
  it('the schema and the workflow know every field', () => {
    const schema = JSON.parse(readFileSync('../.github/chat-schema.json', 'utf8')).properties;
    expect(schema.remind_add.items.properties.repeat.enum).toEqual([...REPEATS]);
    const yml = readFileSync('../.github/workflows/chat.yml', 'utf8').match(/\| \{(reply, [^}]+)\}/)![1].split(', ');
    expect([...yml, 'image'].sort()).toEqual(Object.keys(schema).sort());
  });
});
