// /repo — which repo chat, /sua and /duyet work on. One choice per chat, in KV.
// This repo is public and so are its logs, so work on a private repo runs in the private
// repo `caman`, whose run.yml calls the same workflows (see .github/caman-run.yml).
import type { Env } from './types';
import type { TgCallback } from './telegram-types';
import { sendMessage, answerCallback, editMessage } from './telegram';
import { isAllowed } from './access';

export interface Repo { key: string; name: string; label: string }

export const REPOS: Repo[] = [
  { key: 'morning', name: 'camandaulung/morning', label: '📰 Morning' },
  { key: 'badminton', name: 'camandaulung/zbadminton', label: '🏸 ZBadminton' },
  { key: 'caman', name: 'camandaulung/caman', label: '🐟 Cá Mặn' },
];
export const RUNNER = 'camandaulung/caman';

export const findRepo = (key: string): Repo | undefined => REPOS.find(r => r.key === key.toLowerCase());
export const isHome = (r: Repo): boolean => r.key === 'morning';

export async function currentRepo(env: Env, chatId: number | string): Promise<Repo> {
  return findRepo((await env.STATE.get(`repo:${chatId}`)) || '') ?? REPOS[0];
}

function menu(now: Repo) {
  return {
    text: `📂 Đang làm việc với: <b>${now.label}</b>\nChat, /sua và /duyet áp dụng cho repo này. Bấm để đổi:`,
    keyboard: { inline_keyboard: REPOS.map(r => [{ text: `${r.key === now.key ? '✅ ' : ''}${r.label}`, callback_data: `repo:${r.key}` }]) },
  };
}

export async function cmdRepo(env: Env, chatId: number, arg: string): Promise<string | null> {
  let now = await currentRepo(env, chatId);
  if (arg.trim()) {
    const next = findRepo(arg.trim());
    if (!next) return `Không có repo này. Chọn: ${REPOS.map(r => r.key).join(', ')}`;
    await env.STATE.put(`repo:${chatId}`, next.key);
    now = next;
  }
  const m = menu(now);
  await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, m.text, { reply_markup: m.keyboard });
  return null;
}

export async function onRepoButton(env: Env, cb: TgCallback): Promise<void> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const next = cb.data?.startsWith('repo:') ? findRepo(cb.data.slice(5)) : undefined;
  if (!isAllowed(cb.from.id, env.ALLOWED_CHAT_IDS) || !next || !cb.message) {
    await answerCallback(token, cb.id, 'Nút này không dùng được.');
    return;
  }
  const chatId = cb.message.chat.id;
  await env.STATE.put(`repo:${chatId}`, next.key);
  await answerCallback(token, cb.id, `Đã chuyển sang ${next.label}`);
  const m = menu(next);
  await editMessage(token, chatId, cb.message.message_id, m.text, m.keyboard);
}
