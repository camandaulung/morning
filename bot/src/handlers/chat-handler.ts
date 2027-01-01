// Chat: the Worker only gathers context and starts chat.yml, where Claude Code answers.
// The workflow hands the answer back to POST /chat-reply (deliverReply).
import type { Env, Msg } from '../types';
import type { TgMessage } from '../telegram-types';
import { sendLongMessage, setReaction } from '../telegram';
import { getHistory, appendHistory } from '../memory';
import { retrieveContext, formatContextForPrompt, digestOverview } from '../rag';
import { loadDigest } from '../digest';
import { startRun } from '../dispatch';
import { currentModel } from '../edit-model';
import { currentRepo, findRepo, REPOS } from '../repos';
import { cmdEdit } from '../repo-edit';

const PREFETCH_TOP_K = 10;
const PHOTO_PROMPT = 'Mô tả ngắn gọn ảnh này. Nếu ảnh có chữ, trích lại phần quan trọng.';
// GitHub takes 65,535 characters of inputs in total.
const MAX_HISTORY_MSG = 1500;
const MAX_CONTEXT = 12000;

export interface ChatReply { chat_id: string; user_id?: string; message_id?: string; question: string; reply: string; edit?: string | null; repo?: string; reply_key: string }

function historyText(history: Msg[]): string {
  return history.map(m => `${m.role === 'user' ? 'Người dùng' : 'Caman'}: ${m.text.slice(0, MAX_HISTORY_MSG)}`).join('\n\n');
}

export async function handleChat(msg: TgMessage, text: string, env: Env, token: string): Promise<void> {
  const chatId = msg.chat.id;
  const quoted = msg.reply_to_message;
  const quotedText = quoted?.text || quoted?.caption || '';
  // Sizes are sorted, last = largest. "Cá ơi ảnh này là gì" may reply to someone's photo.
  const photo = (msg.photo ?? quoted?.photo)?.at(-1)?.file_id ?? '';
  const question = text || (photo ? PHOTO_PROMPT : 'Trả lời tin nhắn được trích.');
  const from = msg.from?.first_name ? `(từ ${msg.from.first_name})` : '';

  const [history, data, m, repo] = await Promise.all([
    getHistory(env.STATE, chatId), loadDigest(env.SITE_BASE_URL), currentModel(env), currentRepo(env, chatId),
  ]);
  const now = new Date();
  const related = formatContextForPrompt(retrieveContext(data, question, PREFETCH_TOP_K, now)).slice(0, MAX_CONTEXT);
  const prompt = [
    `REPO ĐANG CHỌN: ${repo.label} (${repo.name})`,
    `KHO TIN\n${digestOverview(data, now)}\nWeb: ${env.SITE_BASE_URL}`,
    `TIN CÓ THỂ LIÊN QUAN (lấy sẵn từ kho, có thể không đúng ý hỏi)\n${related}`,
    history.length ? `LỊCH SỬ CHAT\n${historyText(history)}` : '',
    quotedText ? `TIN NHẮN ĐƯỢC TRÍCH LẠI\n${quotedText}` : '',
    photo ? 'ẢNH GỬI KÈM: photo.jpg' : '',
    `TIN NHẮN CẦN TRẢ LỜI${from && ` ${from}`}\n${question}`,
  ].filter(Boolean).join('\n\n');

  const error = await startRun(env, 'chat.yml', repo, {
    // Comes back in /chat-reply and is stored: the name tells people in a group apart.
    prompt, question: from ? `${from} ${question}` : question,
    photo, chat_id: String(chatId), user_id: String(msg.from?.id ?? ''),
    message_id: String(msg.message_id), model: m.model, effort: m.effort,
  });
  if (error) await sendLongMessage(token, chatId, error);
  // The answer takes about a minute: show at once that the message was seen.
  else await setReaction(token, chatId, msg.message_id, '👀');
}

export async function deliverReply(env: Env, r: ChatReply): Promise<void> {
  const opts = Number(r.message_id)
    ? { reply_parameters: { message_id: Number(r.message_id), allow_sending_without_reply: true } } : {};
  await sendLongMessage(env.TELEGRAM_BOT_TOKEN, r.chat_id, r.reply, opts);
  let said = r.reply;
  if (r.edit) {
    // Same path and same permission check as /sua: a draft branch, live only after /duyet.
    const note = await cmdEdit(env, Number(r.chat_id), Number(r.user_id), r.edit, findRepo(r.repo || '') ?? REPOS[0]);
    await sendLongMessage(env.TELEGRAM_BOT_TOKEN, r.chat_id, note);
    said += `\n[Đã gửi yêu cầu sửa: ${r.edit}]`;
  }
  await appendHistory(env.STATE, r.chat_id, r.question, said);
}
