// /nhantin — which group gets the morning digest. The id lives in KV, not in the public repo.
import type { Env } from './types';
import { isAllowed } from './access';

const KEY = 'digest_chat';

// '' = private messages. A KV error must not stop the digest.
export async function digestChat(env: Env): Promise<string> {
  try {
    return (await env.STATE.get(KEY)) || '';
  } catch (e) {
    console.error('[digest-chat]', e);
    return '';
  }
}

export async function cmdDigestHere(env: Env, chatId: number, userId: number): Promise<string> {
  if (!isAllowed(userId, env.ALLOWED_CHAT_IDS)) return '🔒 Lệnh này chỉ dành cho tài khoản được cấp quyền.';
  if (chatId === userId) {
    await env.STATE.delete(KEY);
    return '✅ Bản tin sáng sẽ gửi riêng cho từng người như trước.';
  }
  await env.STATE.put(KEY, String(chatId));
  return '✅ Từ giờ bản tin sáng gửi vào group này, không gửi riêng nữa.';
}
