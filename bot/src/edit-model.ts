// /model — which Claude model and effort chat and /sua run with. One setting for both users, in KV.
import type { Env } from './types';
import { isAllowed } from './access';

export interface EditModel { model: string; effort: string }

const KEY = 'edit_model';
// Keep in step with the choices in .github/workflows/edit.yml and chat.yml
export const MODELS: Record<string, { id: string; label: string }> = {
  opus:   { id: 'claude-opus-5-6',   label: 'Opus 5.6' },
  sonnet: { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
  haiku:  { id: 'claude-haiku-5-5',  label: 'Haiku 5.5' },
  fable:  { id: 'claude-fable-5-2',  label: 'Fable 5.2' },
};
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const DEFAULT: EditModel = { model: MODELS.opus.id, effort: 'medium' };

const HELP = `Đổi: /model &lt;tên&gt; &lt;mức&gt;, ví dụ /model sonnet high
Tên: ${Object.keys(MODELS).join(', ')}
Mức suy nghĩ: ${EFFORTS.join(', ')}`;

export function modelLabel(m: EditModel): string {
  const known = Object.values(MODELS).find(x => x.id === m.model);
  return `${known?.label ?? m.model} · ${m.effort}`;
}

export async function currentModel(env: Env): Promise<EditModel> {
  try {
    const m = JSON.parse((await env.STATE.get(KEY)) || 'null') as EditModel | null;
    // A stored model that is no longer offered would be rejected by the workflow.
    if (m && EFFORTS.includes(m.effort) && Object.values(MODELS).some(x => x.id === m.model)) return m;
  } catch (e) {
    console.error('[edit-model]', e);
  }
  return DEFAULT;
}

export async function cmdModel(env: Env, userId: number, arg: string): Promise<string> {
  if (!isAllowed(userId, env.ALLOWED_CHAT_IDS)) return '🔒 Lệnh này chỉ dành cho tài khoản được cấp quyền.';
  const next = { ...await currentModel(env) };
  const words = arg.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return `🧠 Chat và /sua đang dùng: <b>${modelLabel(next)}</b>\n\n${HELP}`;
  for (const w of words) {
    if (Object.hasOwn(MODELS, w)) next.model = MODELS[w].id;
    else if (EFFORTS.includes(w)) next.effort = w;
    else return `Em không hiểu lựa chọn này.\n\n${HELP}`;
  }
  await env.STATE.put(KEY, JSON.stringify(next));
  return `✅ Từ giờ chat và /sua dùng <b>${modelLabel(next)}</b>, áp dụng cho cả hai người.`;
}
