// /doan — guess a number from 1 to 9. One game per chat (a group plays together), in KV.
import type { Env } from './types';

interface Game { target: number; tries: number }

const MIN = 1;
const MAX = 9;
const GAME_TTL_SEC = 86400;

const HOW_TO = `/doan &lt;số&gt; để đoán, ví dụ /doan 5
/doan thua để bỏ cuộc và xem đáp án`;

const keyOf = (chatId: number) => `game:guess:${chatId}`;

async function loadGame(env: Env, chatId: number): Promise<Game | null> {
  try {
    const g = JSON.parse((await env.STATE.get(keyOf(chatId))) || 'null') as Game | null;
    // A game saved with an older, wider range can hold a target nobody may guess: treat it as no game.
    if (g && Number.isInteger(g.target) && g.target >= MIN && g.target <= MAX && Number.isInteger(g.tries)) return g;
  } catch (e) {
    console.error('[guess-game]', e);
  }
  return null;
}

async function saveGame(env: Env, chatId: number, game: Game): Promise<void> {
  await env.STATE.put(keyOf(chatId), JSON.stringify(game), { expirationTtl: GAME_TTL_SEC });
}

function newGame(): Game {
  return { target: MIN + Math.floor(Math.random() * (MAX - MIN + 1)), tries: 0 };
}

function rank(tries: number): string {
  if (tries <= 2) return 'Anh/chị đoán rất giỏi, em xin bái phục!';
  if (tries <= 4) return 'Phong độ ổn đó ạ!';
  return 'Đúng chất cá mặn đau lưng, chậm mà chắc ạ!';
}

export async function cmdGuess(env: Env, chatId: number, arg: string): Promise<string> {
  const word = arg.trim().toLowerCase();

  if (!word) {
    const running = await loadGame(env, chatId);
    if (running) return `🎯 Ván đang chạy, anh/chị đã đoán ${running.tries} lượt.\n\n${HOW_TO}`;
    await saveGame(env, chatId, newGame());
    return `🎯 <b>Đoán số</b>\n\nEm vừa nghĩ ra một số từ ${MIN} đến ${MAX}, mời anh/chị đoán.\n\n${HOW_TO}`;
  }

  if (word === 'thua') {
    const running = await loadGame(env, chatId);
    if (!running) return 'Chưa có ván nào đang chạy ạ. Anh/chị gõ /doan để bắt đầu nhé.';
    await env.STATE.delete(keyOf(chatId));
    return `Đáp án là <b>${running.target}</b>, anh/chị đã đoán ${running.tries} lượt. Gõ /doan để chơi ván mới nhé.`;
  }

  const guess = /^\d+$/.test(word) ? Number(word) : NaN;
  if (!(guess >= MIN && guess <= MAX)) {
    return `Em chỉ nhận số nguyên từ ${MIN} đến ${MAX} ạ, lần này không tính lượt.\n\n${HOW_TO}`;
  }

  const game = (await loadGame(env, chatId)) ?? newGame();
  game.tries += 1;

  if (guess === game.target) {
    await env.STATE.delete(keyOf(chatId));
    return `🎉 Chúc mừng anh/chị đoán trúng! Đáp án là <b>${game.target}</b>, tổng cộng ${game.tries} lượt.\n${rank(game.tries)}\n\nGõ /doan để chơi ván mới nhé.`;
  }

  await saveGame(env, chatId, game);
  const hint = guess < game.target ? 'lớn hơn' : 'nhỏ hơn';
  return `Số cần tìm <b>${hint}</b> ${guess} ạ. Anh/chị đã đoán ${game.tries} lượt.`;
}
