import { describe, it, expect } from 'vitest';
import { cmdStart, cmdMonth, cmdWeek } from '../commands';
import type { DigestData, Env } from '../types';

const item = { title: 'A', url: 'https://a.vn' };
const data = {
  daily: [],
  weekly: [{ weekLabel: 'Tuần 51/2026', fromDate: '2026-12-14', toDate: '2026-12-20', highlights: [item], topRepos: [item], topGaming: [item] }],
  monthly: [{ monthLabel: 'Tháng 11/2026', fromDate: '2026-11-01', toDate: '2026-11-30', topNews: [item] }],
  config: { topics: {} },
} as unknown as DigestData;

describe('commands', () => {
  it('names the rollup sections in Vietnamese, not by field name', () => {
    expect(cmdMonth(data)).toContain('Tin nổi bật');
    expect(cmdWeek(data)).toContain('Repo nổi bật');
    expect(cmdMonth(data) + cmdWeek(data)).not.toMatch(/topNews|topRepos|topGaming|highlights/);
  });

  it('lists all nine topics in /start', () => {
    for (const t of ['vietnam', 'finance', 'tech', 'trending', 'lifestyle', 'sports', 'gaming', 'entertainment', 'gamedev']) {
      expect(cmdStart({ SITE_BASE_URL: 'https://s' } as Env)).toContain(t);
    }
  });
});
