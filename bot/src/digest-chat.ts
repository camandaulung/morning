// /nhantin — which group gets the digests. The id lives in KV, not in the public repo.
import type { Env } from './types';
import { isAllowed } from './access';

const KEY = 'digest_chat';

// '' = no group chosen: private messages. Throws on a KV error, so a caller never
// mistakes an outage for "no group".
export async function digestChat(env: Env): Promise<string> {
  return (await env.STATE.get(KEY)) || '';
}

export async function cmdDigestHere(env: Env, chatId: number, userId: number): Promise<string> {
  if (!isAllowed(userId, env.ALLOWED_CHAT_IDS)) return '🔒 Lệnh này chỉ dành cho tài khoản được cấp quyền.';
  if (chatId === userId) {
    await env.STATE.delete(KEY);
    return '✅ Bản tin sẽ gửi riêng cho từng người như trước.';
  }
  await env.STATE.put(KEY, String(chatId));
  return '✅ Từ giờ bản tin sáng và tối gửi vào group này, không gửi riêng nữa.';
}

// Telegram gives a group a new id when it becomes a supergroup; the old one stops working.
export async function followMigration(env: Env, from: number, to: number): Promise<void> {
  if (await digestChat(env) === String(from)) await env.STATE.put(KEY, String(to));
}
