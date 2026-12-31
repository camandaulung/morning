// In a group the bot answers only when spoken to: a command, @mention, a reply to one of
// its messages, or its name. Everything else, service messages included, is ignored.
import type { TgMessage } from './telegram-types';

const START = '(?<![\\p{L}\\p{N}_])';
const END = '(?![\\p{L}\\p{N}_])';
const NAME = new RegExp(`${START}(?:caman|cá mặn|ca man)${END}`, 'iu');
// "cá" is also a fish and the start of many words, so it counts only as a call:
// first word of the message, or "cá ơi" anywhere.
const NOT_A_CALL = 'nhân|cược|độ|biệt|tính|thể|hồi|ngừ|voi|mập|kho|chép|heo|sấu|cảnh|koi';
const CALL = new RegExp(`^[^\\p{L}\\p{N}]*(?:(?:ê|này|hey|hi|alo|chào)\\s+)?cá${END}(?!\\s+(?:${NOT_A_CALL})${END})|${START}(?:cá ơi|ca oi)${END}`, 'iu');

export function isAddressed(msg: TgMessage, botUsername: string): boolean {
  const text = (msg.text || msg.caption || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const me = botUsername.toLowerCase();
  const command = text.match(/^\/\w+(?:@(\w+))?/);
  if (command) return !command[1] || command[1].toLowerCase() === me;
  if (new RegExp(`@${me}\\b`, 'i').test(text)) return true;
  if (msg.reply_to_message?.from?.username?.toLowerCase() === me) return true;
  return NAME.test(text) || CALL.test(text);
}
