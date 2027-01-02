// handleUpdate: gate → rate limit → normalize msg (voice/photo/text) → dispatch.
// Order preserved from the original index.ts to avoid changing observable behavior.
import type { Env } from './types';
import type { TgMessage, TgUpdate } from './telegram-types';
import { getUpdateMessage } from './telegram-types';
import { sendMessage, sendChatAction } from './telegram';
import { isAllowed } from './access';
import { isAddressed } from './addressed';
import { followMigration } from './digest-chat';
import { moveHome, onReminderButton } from './home';
import { listen } from './heard';
import { onRepoButton } from './repos';
import { checkRateLimit } from './memory';
import { transcribeVoice } from './handlers/voice-handler';
import { routeCommand } from './handlers/command-router';
import { handleChat } from './handlers/chat-handler';

export async function handleUpdate(update: TgUpdate, env: Env): Promise<void> {
  if (update.callback_query) {
    const press = update.callback_query.data?.startsWith('rem:') ? onReminderButton : onRepoButton;
    await press(env, update.callback_query);
    return;
  }
  const msg = getUpdateMessage(update);
  if (!msg) return;

  if (msg.migrate_to_chat_id) {
    await followMigration(env, msg.chat.id, msg.migrate_to_chat_id);
    await moveHome(env, msg.chat.id, msg.migrate_to_chat_id);
    return;
  }

  const chatId = msg.chat?.id;
  const userId = msg.from?.id;
  if (!chatId || !userId) return;

  const token = env.TELEGRAM_BOT_TOKEN;

  // M7: any unexpected throw below still gets a friendly reply instead of silence.
  try {
    await dispatch(msg, chatId, userId, env, token);
  } catch (e) {
    console.error('[router] dispatch error:', e);
    await sendMessage(token, chatId, '😅 Có lỗi xảy ra, lát thử lại giúp em nhé.').catch(() => {});
  }
}

async function dispatch(msg: TgMessage, chatId: number, userId: number, env: Env, token: string): Promise<void> {
  // Whitelist gate: the sender decides, so the bot also works in a group. Other group
  // members get silence instead of a refusal on every message.
  if (!isAllowed(userId, env.ALLOWED_CHAT_IDS)) {
    if (chatId !== userId) return;
    await sendMessage(token, chatId, '🔒 Bot riêng, chỉ dành cho tài khoản được cấp quyền.');
    return;
  }

  const inGroup = chatId !== userId;
  if (inGroup && !isAddressed(msg, env.BOT_USERNAME)) {
    // Never answer here, not even with an error.
    await listen(env, msg).catch(e => console.error('[heard]', e));
    return;
  }

  // Rate limit
  const rl = await checkRateLimit(env.STATE, userId);
  if (!rl.ok) {
    await sendMessage(token, chatId, '⏱️ Cả nhà hỏi hơi nhiều rồi, nghỉ ngơi tí em cũng nghỉ 🐟 (60 msg/giờ). Chờ 1 lát nhé.');
    return;
  }

  // Typing indicator
  sendChatAction(token, chatId, 'typing').catch(() => {});

  // Voice → transcribe → treat as text
  let text: string | undefined = msg.text || msg.caption;
  if (!text && msg.voice) {
    const r = await transcribeVoice(msg, env, token);
    if (r.stop) return;
    text = r.text;
  }

  // In a group people address the bot by name: "@bot câu hỏi".
  const trimmed = (text || '').replace(new RegExp(`^\\s*@${env.BOT_USERNAME}\\b`, 'i'), '').trim();

  // ── Command routing ──────────────────────────────────────────────────────
  if (trimmed.startsWith('/')) {
    await routeCommand(trimmed, msg, userId, env, token);
    return;
  }

  // "@bot" alone is fine when it points at a photo or at another message.
  const quoted = msg.reply_to_message;
  if (!trimmed && !msg.photo && !(inGroup && text && (quoted?.text || quoted?.caption || quoted?.photo))) {
    if (inGroup && !text) return; // a sticker or file sent as a reply to the bot
    await sendMessage(token, chatId, 'Em chỉ hiểu text/voice/ảnh. Gửi lại giúp em nhé.');
    return;
  }

  await handleChat(msg, trimmed, env, token);
}
