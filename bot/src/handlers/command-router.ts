// Slash command dispatch table — loads digest at most once per command (M3)
import type { Env, DigestData } from '../types';
import type { TgMessage } from '../telegram-types';
import { sendLongMessage, esc } from '../telegram';
import { loadDigest } from '../digest';
import {
  cmdStart, cmdHelp, cmdDigest, cmdTopic, cmdWeek, cmdMonth,
  cmdClear,
} from '../commands';
import { cmdDigestHere } from '../digest-chat';
import { handleChat } from './chat-handler';
import { cmdModel } from '../edit-model';
import { cmdGuess } from '../guess-game';
import { cmdHome } from '../home';
import { cmdListen } from '../heard';
import { cmdRepo } from '../repos';
import { cmdEdit, cmdMerge } from '../repo-edit';

const DIGEST_COMMANDS = new Set(['/digest', '/topic', '/week', '/month']);

export async function routeCommand(
  trimmedText: string, msg: TgMessage, userId: number, env: Env, token: string,
): Promise<void> {
  const chatId = msg.chat.id;
  const [rawCmd, ...rest] = trimmedText.split(/\s+/);
  const cmd = rawCmd.split('@')[0].toLowerCase();
  const arg = rest.join(' ');

  // Load digest once for the whole group of commands that need it, instead
  // of once per switch case.
  const data: DigestData | null = DIGEST_COMMANDS.has(cmd) ? await loadDigest(env.SITE_BASE_URL) : null;

  let reply: string | null = null;

  switch (cmd) {
    case '/start': reply = cmdStart(env); break;
    case '/help':  reply = cmdHelp(env); break;
    case '/clear': reply = await cmdClear(env, chatId); break;
    case '/digest': reply = cmdDigest(data as DigestData); break;
    case '/topic':  reply = cmdTopic(data as DigestData, arg); break;
    case '/week':   reply = cmdWeek(data as DigestData); break;
    case '/month':  reply = cmdMonth(data as DigestData); break;
    case '/img':
      if (arg) { await handleChat(msg, `Vẽ ảnh: ${arg}`, env, token); return; }
      reply = 'Cú pháp: /img mô tả ảnh. Muốn chế ảnh có sẵn: gửi ảnh kèm lời nhờ, hoặc trả lời tấm ảnh đó.';
      break;
    case '/sua':    reply = await cmdEdit(env, chatId, userId, trimmedText.slice(rawCmd.length)); break;
    case '/repo':   reply = await cmdRepo(env, chatId, arg); break;
    case '/nha':    reply = await cmdHome(env, chatId); break;
    case '/nghe':   reply = await cmdListen(env, chatId); break;
    case '/nhantin': reply = await cmdDigestHere(env, chatId, userId); break;
    case '/model':  reply = await cmdModel(env, userId, arg); break;
    case '/duyet':  reply = await cmdMerge(env, chatId, userId, arg); break;
    case '/doan':   reply = await cmdGuess(env, chatId, arg); break;
    default:
      reply = `❓ Không nhận diện lệnh <code>${esc(cmd)}</code>. Gõ /help để xem menu.`;
  }

  if (reply) {
    await sendLongMessage(token, chatId, reply);
  }
}
