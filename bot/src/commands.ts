// Slash command handlers — return HTML reply text
import type { Env, DigestData, DigestItem } from './types';
import { esc } from './telegram';
import { forget } from './heard';
import { clearHistory } from './memory';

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
  return `🐟 <b>Caman, quản gia nhà mình đây</b>
Lưng đau nhưng việc gì cũng cân. Gọi "cá ơi", tag em, hoặc trả lời tin của em.

🏠 <b>Trong nhà</b>
• "Nhớ giúp mật khẩu wifi khách là..."
• "8h tối nhắc đổ rác", "mùng 5 hằng tháng nhắc tiền điện"
• "Tối nay ăn gì, mở bình chọn đi"
/nha: sổ nhà và lời nhắc

🌏 <b>Ngoài phố</b>
• Hỏi gì cũng được, gửi link hay ảnh cũng xong
/digest /week /month, /topic ${TOPIC_NAMES}

🛠️ <b>Việc nặng</b>
• "Sửa web giúp...", "chế tấm này giúp"
/repo /sua /duyet /model /img /nhantin /clear
/nghe: bật hoặc tắt cho em nghe chuyện trong group
/doan — chơi đoán số từ 1 đến 9

${env.SITE_BASE_URL}`;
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

// ── /clear ───────────────────────────────────────────────────────────────────

export async function cmdClear(env: Env, chatId: number): Promise<string> {
  await clearHistory(env.STATE, chatId);
  await forget(env, chatId);
  return '✅ Đã xóa lịch sử chat.';
}
