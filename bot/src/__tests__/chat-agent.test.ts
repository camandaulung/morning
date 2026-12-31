import { describe, it, expect } from 'vitest';
import { retrieveContext, detectScope, fold, digestOverview } from '../rag';
import type { DigestData } from '../types';

// 2026-10-08 10:58 VN = 03:58 UTC
const NOW = new Date('2026-10-08T03:58:00Z');

const data: DigestData = {
  daily: [
    {
      date: '2026-10-08', dayLabel: 'Thứ Năm',
      finance: [
        { title: '💰 Giá vàng tụt xuống mức thấp nhất 2 tháng', url: 'https://x.vn/vang', desc: 'Vàng SJC giảm mạnh.' },
        { title: '🏠 Lãi suất vay mua nhà ở xã hội 6,5%/năm', url: 'https://x.vn/nha', desc: 'Gói vay ưu đãi.' },
      ],
      tech: [{ title: '🚀 Microsoft đại tu thanh tìm kiếm Windows 11', url: 'https://x.vn/win', desc: 'Search mới.' }],
    },
    {
      date: '2026-10-07', dayLabel: 'Thứ Tư',
      gamedev: [{ title: '🕹️ Donchitos/Claude-Code-Game-Studios', url: 'https://github.com/Donchitos/Claude-Code-Game-Studios', desc: 'Game studio bằng Claude Code.', stars: '25.8K+' }],
      finance: [{ title: '📈 VN-Index vượt 1.700 điểm', url: 'https://x.vn/vni', desc: 'Chứng khoán tăng.' }],
    },
  ],
  weekly: [],
  monthly: [],
  config: { topics: {
    finance_market: { output_field: 'finance', section_label: 'Tài chính' },
    tech_gadget: { output_field: 'tech', section_label: 'Tech & Gadget' },
    gamedev_repos: { output_field: 'gamedev', section_label: 'GitHub GameDev' },
  } },
};

describe('rag — day scope + overview', () => {
  it('detects hnay / sáng nay / vừa post as today (VN time)', () => {
    for (const q of ['đọc được mấy tin vừa post hnay ko', 'uh a hỏi tin sáng nay', 'hom nay co gi']) {
      expect(detectScope(fold(q), NOW)).toEqual({ date: '2026-10-08' });
    }
    expect(detectScope(fold('hôm qua'), NOW)).toEqual({ date: '2026-10-07' });
    expect(detectScope(fold('tin ngày 7/10'), NOW)).toEqual({ date: '2026-10-07' });
  });

  it('returns the whole of today\'s card for "tin sáng nay"', () => {
    const items = retrieveContext(data, 'uh a hỏi tin sáng nay', 10, NOW);
    expect(items.map(i => i.url)).toEqual(['https://x.vn/vang', 'https://x.vn/nha', 'https://x.vn/win']);
    expect(items[0]).toMatchObject({ date: '2026-10-08', topic: 'Tài chính' });
  });

  it('matches accent-less queries', () => {
    expect(retrieveContext(data, 'gia vang', 5, NOW)[0].url).toBe('https://x.vn/vang');
  });

  it('filters by topic mention', () => {
    const items = retrieveContext(data, 'tin tài chính', 10, NOW);
    expect(items.every(i => i.topic === 'Tài chính')).toBe(true);
    expect(items).toHaveLength(3);
  });

  it('does not read one syllable of a label as the topic', () => {
    // "chính sách" (policy) shares a syllable with "Tài chính" (finance).
    const items = retrieveContext(data, 'chính sách tìm kiếm của Microsoft', 10, NOW);
    expect(items[0].url).toBe('https://x.vn/win');
  });

  it('still accepts each word of an English label as the topic', () => {
    expect(retrieveContext(data, 'tin github', 10, NOW).every(i => i.topic === 'GitHub GameDev')).toBe(true);
    expect(retrieveContext(data, 'tin gadget', 10, NOW).every(i => i.topic === 'Tech & Gadget')).toBe(true);
  });

  it('a day without a year is the most recent one, also just after New Year', () => {
    const jan = new Date('2027-01-05T03:00:00Z');
    expect(detectScope(fold('tin ngày 25/12'), jan)).toEqual({ date: '2026-12-25' });
    expect(detectScope(fold('tin ngày 5/1'), jan)).toEqual({ date: '2027-01-05' });
  });

  it('falls back to newest items instead of empty context', () => {
    expect(retrieveContext(data, 'zzzz qqqq', 2, NOW)).toHaveLength(2);
  });

  it('overview header names today and latest card', () => {
    const o = digestOverview(data, NOW);
    expect(o).toContain('2026-10-08');
    expect(o).toContain('3 tin');
  });
});

