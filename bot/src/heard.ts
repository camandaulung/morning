// What the two users say to each other in the family group, so Caman knows what is going on
// when called. Kept one day, only for the group chosen with /nhantin. /nghe turns it off.
import type { Env } from './types';
import type { TgMessage } from './telegram-types';
import { digestChat } from './digest-chat';
import { vnTime } from './home';
import { callName } from './people';

const TTL_SEC = 86400;
const MAX_TEXT = 250;   // key metadata holds 1024 bytes, a Vietnamese letter takes up to 3
const MAX_TOTAL = 6000;
const offKey = (chatId: number) => `heard_off:${chatId}`;
// One key per message: an edit overwrites it, and quick messages cannot erase each other.
const prefix = (chatId: number) => `heard:${chatId}:`;

interface Heard { from: string; text: string; at: number }

export async function listen(env: Env, msg: TgMessage): Promise<void> {
  const text = (msg.text || msg.caption || '').normalize('NFC').trim();
  const chatId = msg.chat.id;
  if (text.length < 4 || text.startsWith('/')) return;
  if (await digestChat(env) !== String(chatId) || await env.STATE.get(offKey(chatId))) return;
  const metadata: Heard = { from: (callName(msg.from, env.ALLOWED_CHAT_IDS) || '?').slice(0, 30), text: text.slice(0, MAX_TEXT), at: msg.date };
  await env.STATE.put(prefix(chatId) + String(msg.message_id).padStart(12, '0'), '', { expirationTtl: TTL_SEC, metadata });
}

async function keys(env: Env, chatId: number) {
  const all: { name: string; metadata?: Heard }[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.STATE.list<Heard>({ prefix: prefix(chatId), cursor });
    all.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return all;
}

// Newest lines that fit, oldest first.
export async function heardText(env: Env, chatId: number): Promise<string> {
  if (chatId > 0) return ''; // a private chat
  const lines: string[] = [];
  let size = 0;
  for (const { metadata: h } of (await keys(env, chatId)).reverse()) {
    if (!h) continue;
    const line = `${vnTime(h.at * 1000).slice(0, 8)} ${h.from}: ${h.text}`;
    if ((size += line.length + 1) > MAX_TOTAL) break;
    lines.unshift(line);
  }
  return lines.join('\n');
}

export async function forget(env: Env, chatId: number): Promise<void> {
  if (chatId < 0) await Promise.all((await keys(env, chatId)).map(k => env.STATE.delete(k.name)));
}

export async function cmdListen(env: Env, chatId: number): Promise<string> {
  if (await digestChat(env) !== String(chatId)) return 'Em chỉ nghe chuyện trong group nhận bản tin (gõ /nhantin ở group đó).';
  if (await env.STATE.get(offKey(chatId))) {
    await env.STATE.delete(offKey(chatId));
    return '👂 Em mở tai lại rồi. Chuyện trong group em nhớ 1 ngày. Gõ /nghe lần nữa là em bịt tai.';
  }
  await env.STATE.put(offKey(chatId), '1');
  await forget(env, chatId);
  return '🙉 Em bịt tai rồi, chuyện đã nghe cũng xóa sạch. Gõ /nghe lần nữa để em nghe tiếp.';
}
