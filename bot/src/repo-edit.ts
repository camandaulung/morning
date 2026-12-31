// /sua and /duyet — whitelisted users change this repo from Telegram. The Worker only
// starts edit.yml; Claude Code, the tests and the git push run in GitHub Actions, and
// the workflow itself replies to the chat when it is done.
import type { Env } from './types';
import { esc } from './telegram';
import { isAllowed } from './access';
import { postDispatch } from './dispatch';
import { currentModel, modelLabel } from './edit-model';

const EDIT_HELP = `Cú pháp:
/sua &lt;yêu cầu&gt; — ví dụ: /sua đổi màu nút lưu sang xanh
/sua #&lt;mã&gt; &lt;yêu cầu&gt; — sửa tiếp trên bản đang chờ duyệt`;

// The router checks the sender too; an edit command must not depend on that alone.
function refusal(env: Env, userId: number): string | null {
  if (!isAllowed(userId, env.ALLOWED_CHAT_IDS)) return '🔒 Lệnh này chỉ dành cho tài khoản được cấp quyền.';
  if (!env.GH_DISPATCH_TOKEN) return '⚠️ Bot chưa có GH_DISPATCH_TOKEN nên chưa gọi được GitHub.';
  return null;
}

async function start(env: Env, inputs: Record<string, string>, ok: string): Promise<string> {
  try {
    const res = await postDispatch(env, 'edit.yml', inputs);
    if (res.status === 204 || res.status === 200) return ok;
    console.error('[repo-edit] dispatch', res.status, (await res.text().catch(() => '')).slice(0, 200));
    return `😅 GitHub không nhận lệnh (HTTP ${res.status}). Anh/chị thử lại sau nhé.`;
  } catch (e) {
    console.error('[repo-edit] dispatch error:', e);
    return '😅 Không gọi được GitHub. Anh/chị thử lại sau nhé.';
  }
}

export async function cmdEdit(env: Env, chatId: number, userId: number, text: string): Promise<string> {
  const no = refusal(env, userId);
  if (no) return no;
  const [, code = '', request = ''] = text.trim().match(/^(?:#(\d+)(?:\s+|$))?([\s\S]*)$/) || [];
  if (!request.trim()) return EDIT_HELP;
  const m = await currentModel(env);
  return start(env, { action: 'edit', code, request: request.trim(), chat_id: String(chatId), model: m.model, effort: m.effort },
    `🛠️ Đã nhận${code ? ` (sửa tiếp #${esc(code)})` : ''}. Claude Code (${modelLabel(m)}) đang sửa, xong em nhắn lại.`);
}

export async function cmdMerge(env: Env, chatId: number, userId: number, arg: string): Promise<string> {
  const no = refusal(env, userId);
  if (no) return no;
  const code = arg.trim().replace(/^#/, '');
  if (!/^\d+$/.test(code)) return 'Cú pháp: /duyet &lt;mã&gt; — mã nằm trong tin nhắn báo sửa xong.';
  return start(env, { action: 'merge', code, request: '', chat_id: String(chatId) },
    `🔎 Đang chạy test và gộp #${esc(code)}, xong em nhắn lại.`);
}
