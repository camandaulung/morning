// The butler's memory of one chat: notes that do not expire, and reminders that the
// every-minute cron sends. Claude asks for changes in its answer; this file applies them.
import type { Env } from './types';
import type { TgCallback } from './telegram-types';
import { sendMessage, answerCallback, editMessage, esc } from './telegram';
import { isAllowed } from './access';
import { callName } from './people';

export const MINUTE_CRON = '* * * * *';
export const REPEATS = ['once', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const;
type Repeat = typeof REPEATS[number];

export interface Note { id: number; text: string }
export interface Reminder { id: number; chat: string; at: number; text: string; repeat: Repeat; day: number }
export interface HomeChanges {
  note_add?: string[] | null; note_remove?: number[] | null;
  remind_add?: { at: string; text: string; repeat: string }[] | null; remind_remove?: number[] | null;
}

const MAX_NOTES = 60, MAX_NOTE = 200, MAX_REMINDERS = 30, MAX_REMINDER = 150;
const MIN = 60_000, DAY = 86_400_000, VN = 7 * 3_600_000;
const WHEN: Record<Repeat, string> = { once: '', daily: 'mỗi ngày', weekdays: 'thứ 2 đến thứ 6', weekly: 'mỗi tuần', monthly: 'mỗi tháng', yearly: 'mỗi năm' };

async function load<T>(env: Env, key: string): Promise<T[]> {
  const v = JSON.parse((await env.STATE.get(key)) || '[]');
  return Array.isArray(v) ? v : [];
}
const save = (env: Env, key: string, v: unknown[]) => env.STATE.put(key, JSON.stringify(v));
const nextId = (list: { id: number }[]) => list.reduce((n, x) => Math.max(n, x.id), 0) + 1;

export const getNotes = (env: Env, chat: number | string) => load<Note>(env, `notes:${chat}`);
export const getReminders = async (env: Env, chat: number | string) =>
  (await load<Reminder>(env, 'reminders')).filter(r => r.chat === String(chat)).sort((a, b) => a.at - b.at);

export function vnTime(ms: number): string {
  const d = new Date(ms + VN);
  const p = (n: number) => String(n).padStart(2, '0');
  const day = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getUTCDay()];
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} ${day} ${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
}
const line = (r: Reminder) => `${vnTime(r.at)}${WHEN[r.repeat] && ` (${WHEN[r.repeat]})`}: ${r.text}`;

// `day` is the day of month first asked for, so "ngày 31" comes back after a short month.
export function nextTime(r: Pick<Reminder, 'at' | 'repeat' | 'day'>, now: number): number | null {
  if (r.repeat === 'once') return null;
  const step = (ms: number): number => {
    if (r.repeat === 'daily') return ms + DAY;
    if (r.repeat === 'weekly') return ms + 7 * DAY;
    const d = new Date(ms + VN);
    if (r.repeat === 'weekdays') return ms + DAY * (d.getUTCDay() === 5 ? 3 : d.getUTCDay() === 6 ? 2 : 1);
    const y = d.getUTCFullYear() + (r.repeat === 'yearly' ? 1 : 0), m = d.getUTCMonth() + (r.repeat === 'monthly' ? 1 : 0);
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return Date.UTC(y, m, Math.min(r.day, last), d.getUTCHours(), d.getUTCMinutes()) - VN;
  };
  let at = step(r.at);
  while (at <= now) at = step(at);
  return at;
}

async function addReminder(env: Env, chat: string, at: number, text: string, repeat: Repeat): Promise<Reminder> {
  const all = await load<Reminder>(env, 'reminders');
  const r = { id: nextId(all), chat, at, text: text.slice(0, MAX_REMINDER), repeat, day: new Date(at + VN).getUTCDate() };
  await save(env, 'reminders', [...all, r]);
  return r;
}

// Applies what Claude asked for. Returns lines for the user, so they see the time that was
// really stored, and anything that was refused.
export async function applyHome(env: Env, chatId: string, c: HomeChanges, now = Date.now()): Promise<string[]> {
  const out: string[] = [];
  if (c.note_add?.length || c.note_remove?.length) {
    let notes = (await getNotes(env, chatId)).filter(n => !c.note_remove?.includes(n.id));
    for (const text of c.note_add ?? []) notes = [...notes, { id: nextId(notes), text: text.slice(0, MAX_NOTE) }];
    if (notes.length > MAX_NOTES) out.push(`⚠️ Sổ nhà đầy (${MAX_NOTES} dòng), em chưa ghi. Xóa bớt giúp em: /nha`);
    else await save(env, `notes:${chatId}`, notes);
  }
  if (c.remind_remove?.length) {
    const all = await load<Reminder>(env, 'reminders');
    await save(env, 'reminders', all.filter(r => r.chat !== chatId || !c.remind_remove?.includes(r.id)));
  }
  for (const a of c.remind_add ?? []) {
    const repeat = REPEATS.find(x => x === a.repeat) ?? 'once';
    let at = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(a.at) ? Date.parse(`${a.at}:00+07:00`) : NaN;
    // The answer took a while, so "1 phút nữa" may be just past: send it at the next tick.
    if (at <= now + MIN && at > now - 5 * MIN) at = (Math.floor(now / MIN) + 2) * MIN;
    if (at <= now && repeat !== 'once') at = nextTime({ at, repeat, day: new Date(at + VN).getUTCDate() }, now) ?? NaN;
    if (!(at > now)) { out.push(`⚠️ Chưa hẹn được "${esc(a.text)}": giờ đã qua hoặc không rõ.`); continue; }
    if ((await getReminders(env, chatId)).length >= MAX_REMINDERS) { out.push(`⚠️ Đủ ${MAX_REMINDERS} lời nhắc rồi, xóa bớt giúp em: /nha`); break; }
    out.push(`⏰ ${esc(line(await addReminder(env, chatId, at, a.text, repeat)))}`);
  }
  return out;
}

// For the prompt: ids included, Claude needs them to remove something.
export async function homeText(env: Env, chatId: number | string): Promise<string> {
  const [notes, reminders] = await Promise.all([getNotes(env, chatId), getReminders(env, chatId)]);
  return [
    notes.length ? `SỔ NHÀ (ghi chú lâu dài)\n${notes.map(n => `[${n.id}] ${n.text}`).join('\n')}` : '',
    reminders.length ? `LỜI NHẮC ĐANG HẸN\n${reminders.map(r => `[${r.id}] ${line(r)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

export async function cmdHome(env: Env, chatId: number): Promise<string> {
  const [notes, reminders] = await Promise.all([getNotes(env, chatId), getReminders(env, chatId)]);
  if (!notes.length && !reminders.length) return '🏠 Sổ nhà còn trắng tinh. Nói "cá ơi nhớ giúp..." hoặc "cá ơi 8h tối nhắc đổ rác" là em ghi.';
  return [
    notes.length ? `📒 <b>Sổ nhà</b>\n${notes.map(n => `• ${esc(n.text)}`).join('\n')}` : '',
    reminders.length ? `⏰ <b>Lời nhắc</b>\n${reminders.map(r => `• ${esc(line(r))}`).join('\n')}` : '',
    'Muốn xóa gì cứ bảo em.',
  ].filter(Boolean).join('\n\n');
}

const BUTTONS = { inline_keyboard: [[
  { text: '✅ Xong', callback_data: 'rem:done', style: 'success' },
  { text: '💤 10 phút', callback_data: 'rem:10' },
  { text: '💤 1 tiếng', callback_data: 'rem:60' },
]] };
const BELL = '🔔 ';

// Runs every minute. KV may show an old list for up to a minute, so a reminder goes out only
// in its own minute, or 5+ minutes late if that tick was missed: never twice in between.
export async function runReminders(env: Env, now: number): Promise<void> {
  const tick = Math.floor(now / MIN);
  const due = (r: Reminder) => { const late = tick - Math.floor(r.at / MIN); return late === 0 || late >= 5; };
  const all = await load<Reminder>(env, 'reminders');
  const firing = all.filter(due);
  if (!firing.length) return;
  await save(env, 'reminders', all.flatMap(r => {
    if (!due(r)) return [r];
    const at = nextTime(r, now);
    return at ? [{ ...r, at }] : [];
  }));
  for (const r of firing) await sendMessage(env.TELEGRAM_BOT_TOKEN, r.chat, `${BELL}${esc(r.text)}`, { reply_markup: BUTTONS });
}

export async function onReminderButton(env: Env, cb: TgCallback, now = Date.now()): Promise<void> {
  const token = env.TELEGRAM_BOT_TOKEN, msg = cb.message, what = cb.data?.slice(4) ?? '';
  const text = msg?.text?.startsWith(BELL) ? msg.text.slice(BELL.length) : '';
  if (!isAllowed(cb.from.id, env.ALLOWED_CHAT_IDS) || !msg || !text) {
    await answerCallback(token, cb.id, 'Nút này không dùng được.');
    return;
  }
  if (what === 'done') {
    const who = callName(cb.from, env.ALLOWED_CHAT_IDS);
    await answerCallback(token, cb.id, 'Giỏi! 🐟');
    await editMessage(token, msg.chat.id, msg.message_id, `✅ <s>${esc(text)}</s>${who && ` (${esc(who)})`}`);
    return;
  }
  const r = await addReminder(env, String(msg.chat.id), now + (what === '60' ? 60 : 10) * MIN, text, 'once');
  await answerCallback(token, cb.id, `Lát ${vnTime(r.at).slice(0, 5)} em réo tiếp.`);
  await editMessage(token, msg.chat.id, msg.message_id, `💤 ${esc(text)}, em nhắc lại lúc ${vnTime(r.at).slice(0, 5)}`);
}

// Telegram gives a group a new id when it becomes a supergroup.
export async function moveHome(env: Env, from: number, to: number): Promise<void> {
  const notes = await getNotes(env, from);
  if (notes.length) await save(env, `notes:${to}`, notes);
  const all = await load<Reminder>(env, 'reminders');
  if (all.some(r => r.chat === String(from))) await save(env, 'reminders', all.map(r => r.chat === String(from) ? { ...r, chat: String(to) } : r));
}
