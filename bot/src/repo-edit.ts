// /sua and /duyet — whitelisted users change a repo (see repos.ts) from Telegram. The Worker only
// starts edit.yml; Claude Code, the tests and the git push run in GitHub Actions, and
// the workflow itself replies to the chat when it is done.
import type { Env } from './types';
import { esc } from './telegram';
import { isAllowed } from './access';
import { startRun } from './dispatch';
import { currentRepo, findRepo, type Repo } from './repos';
import { currentModel, modelLabel } from './edit-model';

const EDIT_HELP = `Cú pháp:
/sua &lt;yêu cầu&gt; — ví dụ: /sua đổi màu nút lưu sang xanh
/sua #&lt;mã&gt; &lt;yêu cầu&gt; — sửa tiếp trên bản đang chờ duyệt
Đổi repo: /repo`;

// The router checks the sender too; an edit command must not depend on that alone.
function refusal(env: Env, userId: number): string | null {
  if (!isAllowed(userId, env.ALLOWED_CHAT_IDS)) return '🔒 Lệnh này chỉ dành cho tài khoản được cấp quyền.';
  return null;
}

// "badminton #12 chữ to hơn" → that repo; without a name, the one picked with /repo.
async function pickRepo(env: Env, chatId: number, text: string): Promise<{ repo: Repo; rest: string }> {
  const t = text.trim();
  const named = findRepo(t.split(/\s/, 1)[0]);
  // A sentence may start with such a word ("morning card ..."), so a name needs its code or colon.
  const m = named && t.slice(named.key.length).match(/^(?::|\s+(?=#?\d+(?:\s|$)))\s*/);
  return m ? { repo: named, rest: t.slice(named.key.length + m[0].length) } : { repo: await currentRepo(env, chatId), rest: t };
}

export async function cmdEdit(env: Env, chatId: number, userId: number, text: string, target?: Repo): Promise<string> {
  const no = refusal(env, userId);
  if (no) return no;
  const { repo, rest } = target ? { repo: target, rest: text.trim() } : await pickRepo(env, chatId, text);
  const [, code = '', request = ''] = rest.match(/^(?:#(\d+)(?:\s+|$))?([\s\S]*)$/) || [];
  if (!request.trim()) return EDIT_HELP;
  const m = await currentModel(env);
  return await startRun(env, 'edit.yml', repo, { action: 'edit', code, request: request.trim(), chat_id: String(chatId), model: m.model, effort: m.effort })
    ?? `🛠️ Đã nhận${code ? ` (sửa tiếp #${esc(code)})` : ''}, repo ${repo.label}. Claude Code (${modelLabel(m)}) đang làm, xong em nhắn lại.`;
}

export async function cmdMerge(env: Env, chatId: number, userId: number, arg: string): Promise<string> {
  const no = refusal(env, userId);
  if (no) return no;
  const { repo, rest } = await pickRepo(env, chatId, arg);
  const code = rest.replace(/^#/, '');
  if (!/^\d+$/.test(code)) return 'Cú pháp: /duyet &lt;mã&gt; — mã nằm trong tin nhắn báo sửa xong.';
  return await startRun(env, 'edit.yml', repo, { action: 'merge', code, request: '', chat_id: String(chatId) })
    ?? `🔎 Đang chạy test và gộp #${esc(code)} vào ${repo.label}, xong em nhắn lại.`;
}
