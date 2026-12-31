// Slash command handlers — return HTML reply text
import type { Env, DigestData, DigestItem } from './types';
import { esc } from './telegram';
import { clearHistory } from './memory';
import { openaiImage } from './llm/openai';

// ── Helpers ──────────────────────────────────────────────────────────────────

function topicMeta(config: any): Record<string, { emoji: string; label: string }> {
  const out: Record<string, { emoji: string; label: string }> = {};
  for (const t of Object.values(config?.topics || {}) as any[]) {
    if (t?.output_field) out[t.output_field] = { emoji: t.emoji || '•', label: t.section_label || t.output_field };
  }
  return out;
}

const TOPIC_NAMES = 'vietnam|finance|tech|trending|lifestyle|sports|gaming|entertainment|gamedev';

// Section names of the weekly and monthly rollups (not topics, so not in config.json).
const ROLLUP_META: Record<string, { emoji: string; label: string }> = {
  highlights: { emoji: '⭐', label: 'Tin nổi bật' },
  topNews:    { emoji: '⭐', label: 'Tin nổi bật' },
  topRepos:   { emoji: '🕹️', label: 'Repo nổi bật' },
  topGaming:  { emoji: '🎮', label: 'Game nổi bật' },
};

function fmtItem(it: DigestItem, meta?: { emoji: string }): string {
  const emoji = meta?.emoji || '•';
  const title = esc(it.title || it.name || '');
  const url = it.url;
  const desc = esc((it.desc || '').slice(0, 140));
  const link = url ? `<a href="${esc(url)}"><b>${title}</b></a>` : `<b>${title}</b>`;
  return `${emoji} ${link}${desc ? '\n   ' + desc : ''}`;
}

// ── /start /help ──────────────────────────────────────────────────────────────

export function cmdStart(env: Env): string {
  return `🐟 <b>Cá Mặn Đau Lưng</b>

Em là <b>Caman</b>, trợ lý digest cho anh/chị.

Chat với em ở đây là Claude Code trả lời, mất khoảng 1 phút. Trong group: tag em, trả lời tin của em, hoặc gọi "cá ơi", "cá mặn", "caman".

/digest — bảng tin hôm nay
/topic ${TOPIC_NAMES}
/week — tổng kết tuần
/month — tổng kết tháng
/img &lt;prompt&gt; — sinh ảnh
/sua &lt;yêu cầu&gt; — Claude Code sửa web/bot/bản tin này
/duyet &lt;mã&gt; — đưa bản sửa lên bản chính
/model — xem hoặc đổi model Claude
/nhantin — gửi bản tin sáng và tối vào chat đang gõ lệnh
/clear — xóa lịch sử chat
/help — menu

Có thể gửi:
• Voice message → em transcribe rồi trả lời
• Link → em đọc và tóm tắt
• Ảnh, có thể kèm câu hỏi

Xem web: ${env.SITE_BASE_URL}`;
}

export function cmdHelp(env: Env): string { return cmdStart(env); }

// ── /digest ──────────────────────────────────────────────────────────────────

export function cmdDigest(data: DigestData): string {
  const card = data.daily[0];
  if (!card) return '📭 Chưa có card daily nào ạ.';
  const meta = topicMeta(data.config);
  const lines: string[] = [`📰 <b>Digest ${esc(card.dateLabel || card.date)}</b> (${esc(card.dayLabel || '')})`, ''];
  for (const [field, arr] of Object.entries(card)) {
    if (!Array.isArray(arr) || !arr.length) continue;
    const m = meta[field] || { emoji: '•', label: field };
    lines.push(`${m.emoji} <b>${esc(m.label)}</b>`);
    for (const it of (arr as DigestItem[]).slice(0, 3)) lines.push(fmtItem(it as DigestItem));
    lines.push('');
  }
  return lines.join('\n');
}

// ── /topic <name> ────────────────────────────────────────────────────────────

export function cmdTopic(data: DigestData, arg: string): string {
  const wanted = arg.trim().toLowerCase();
  if (!wanted) return `Cú pháp: /topic ${TOPIC_NAMES}`;
  const meta = topicMeta(data.config);
  const field = Object.keys(meta).find(f => f.toLowerCase().includes(wanted) || wanted.includes(f.toLowerCase()));
  if (!field) return `Không có topic "${esc(wanted)}". Chọn: ${Object.keys(meta).join(', ')}`;

  const items: DigestItem[] = [];
  for (const card of data.daily.slice(0, 7)) {
    const arr = (card as any)[field];
    if (Array.isArray(arr)) items.push(...arr);
    if (items.length >= 8) break;
  }
  if (!items.length) return `📭 Tuần vừa rồi chưa có tin ${esc(meta[field].label)}.`;

  const m = meta[field];
  const lines = [`${m.emoji} <b>${esc(m.label)}</b> — 7 ngày gần nhất`, ''];
  for (const it of items.slice(0, 6)) lines.push(fmtItem(it));
  return lines.join('\n');
}

// ── /week ────────────────────────────────────────────────────────────────────

export function cmdWeek(data: DigestData): string {
  const w = data.weekly[0];
  if (!w) return '📭 Chưa có weekly digest.';
  const meta = topicMeta(data.config);
  const lines = [`📅 <b>${esc(w.weekLabel)}</b> (${w.fromDate} → ${w.toDate})`, ''];
  for (const [field, arr] of Object.entries(w)) {
    if (!Array.isArray(arr) || !arr.length) continue;
    const m = meta[field] || ROLLUP_META[field] || { emoji: '•', label: field };
    lines.push(`${m.emoji} <b>${esc(m.label)}</b>`);
    for (const it of (arr as DigestItem[]).slice(0, 3)) lines.push(fmtItem(it));
    lines.push('');
  }
  return lines.join('\n');
}

// ── /month ───────────────────────────────────────────────────────────────────

export function cmdMonth(data: DigestData): string {
  const m = data.monthly[0];
  if (!m) return '📭 Chưa có monthly digest.';
  const meta = topicMeta(data.config);
  const lines = [`📆 <b>${esc(m.monthLabel)}</b> (${m.fromDate} → ${m.toDate})`, ''];
  for (const [field, arr] of Object.entries(m)) {
    if (!Array.isArray(arr) || !arr.length) continue;
    const mm = meta[field] || ROLLUP_META[field] || { emoji: '•', label: field };
    lines.push(`${mm.emoji} <b>${esc(mm.label)}</b>`);
    for (const it of (arr as DigestItem[]).slice(0, 3)) lines.push(fmtItem(it));
    lines.push('');
  }
  return lines.join('\n');
}

// ── /img <prompt> — OpenAI image ─────────────────────────────────────────────

export async function cmdImg(env: Env, prompt: string): Promise<{ imageUrl?: string; imageBytes?: Uint8Array; error?: string }> {
  if (!prompt.trim()) return { error: 'Cú pháp: /img mô tả ảnh muốn sinh' };
  const result = await openaiImage(env.OPENAI_API_KEY, env.OPENAI_IMAGE_MODEL, prompt);
  if (result.url || result.bytes) return { imageUrl: result.url, imageBytes: result.bytes };
  return { error: `😅 Sinh ảnh thất bại: ${result.error || 'không rõ nguyên nhân'}` };
}

// ── /clear ───────────────────────────────────────────────────────────────────

export async function cmdClear(env: Env, chatId: number): Promise<string> {
  await clearHistory(env.STATE, chatId);
  return '✅ Đã xóa lịch sử chat.';
}
