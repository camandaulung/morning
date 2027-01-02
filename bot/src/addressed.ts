// In a group the bot answers only when spoken to: a command, @mention, a reply to one of
// its messages, or its name. Everything else, service messages included, is ignored.
import type { TgMessage } from './telegram-types';

const START = '(?<![\\p{L}\\p{N}_])';
const END = '(?![\\p{L}\\p{N}_])';
const NAME = new RegExp(`${START}(?:caman|cá mặn|ca man)${END}`, 'iu');
// "cá" is also a fish and part of other words. It is a call anywhere in the message, except
// after a word that makes it food or an animal ("ăn cá") or before one that changes its
// meaning ("cá nhân"). "cá ơi" always is a call.
const FISH_BEFORE = 'ăn|con|mua|bán|câu|nuôi|bắt|nấu|kho|chiên|rán|nướng|hấp|luộc|canh|lẩu|bún|cháo|gỏi|chả|mắm|món|thịt|tôm|thèm|làm|đàn|bể|hồ|ao|chợ|khúc|ký|kí|kg|lát|đầu|xương|mùi|dầu|vảy|trứng|và|với|hay|hoặc|có|đánh';
const NOT_A_CALL = 'nhân|cược|độ|biệt|tính|thể|hồi|ngừ|voi|mập|kho|chép|heo|sấu|cảnh|koi|lóc|thu|basa|tra|trê|rô|nục|chiên|nướng|hấp|viên|sống|tươi|biển|đồng|khô|kiếm|trích|cơm|chua|bống|chim|mú|diêu|đuối|ngựa|tháng';
const CALL = new RegExp(`(?<!${START}(?:${FISH_BEFORE})\\s)${START}cá${END}(?!\\s+(?:${NOT_A_CALL})${END})|${START}(?:cá ơi|ca oi)${END}`, 'iu');

export function isAddressed(msg: TgMessage, botUsername: string): boolean {
  const text = (msg.text || msg.caption || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const me = botUsername.toLowerCase();
  const command = text.match(/^\/\w+(?:@(\w+))?/);
  if (command) return !command[1] || command[1].toLowerCase() === me;
  if (new RegExp(`@${me}\\b`, 'i').test(text)) return true;
  if (msg.reply_to_message?.from?.username?.toLowerCase() === me) return true;
  return NAME.test(text) || CALL.test(text);
}
