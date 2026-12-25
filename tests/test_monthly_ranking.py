"""Test monthly_ranking — dedup by URL, rank news and repos."""
import json

import generate_monthly
from monthly_ranking import dedupe_by_url, rank_news, rank_repos


class TestDedupeByUrl:
    """dedupe_by_url: keep first occurrence per URL (chronologically earliest)."""

    def test_no_duplicates(self):
        """No duplicate URLs."""
        items = [
            {"url": "https://a.com", "title": "A"},
            {"url": "https://b.com", "title": "B"},
        ]
        result = dedupe_by_url(items)
        assert len(result) == 2
        assert result[0]["url"] == "https://a.com"
        assert result[1]["url"] == "https://b.com"

    def test_duplicate_urls_keep_first(self):
        """Duplicate URLs keep first occurrence."""
        items = [
            {"url": "https://example.com", "title": "First"},
            {"url": "https://other.com", "title": "Other"},
            {"url": "https://example.com", "title": "Duplicate"},
        ]
        result = dedupe_by_url(items)
        assert len(result) == 2
        assert result[0]["title"] == "First"
        assert result[1]["title"] == "Other"

    def test_multiple_duplicates(self):
        """Multiple items with same URL."""
        items = [
            {"url": "https://a.com", "title": "A1"},
            {"url": "https://a.com", "title": "A2"},
            {"url": "https://a.com", "title": "A3"},
        ]
        result = dedupe_by_url(items)
        assert len(result) == 1
        assert result[0]["title"] == "A1"

    def test_empty_url_ignored(self):
        """Items with no/empty URL are ignored."""
        items = [
            {"url": "", "title": "NoURL"},
            {"url": "https://a.com", "title": "A"},
        ]
        result = dedupe_by_url(items)
        assert len(result) == 1
        assert result[0]["url"] == "https://a.com"

    def test_missing_url_key_ignored(self):
        """Items without URL key are ignored."""
        items = [
            {"title": "NoKey"},
            {"url": "https://a.com", "title": "A"},
        ]
        result = dedupe_by_url(items)
        assert len(result) == 1

    def test_order_preserved(self):
        """Order of first occurrences preserved."""
        items = [
            {"url": "https://z.com", "title": "Z"},
            {"url": "https://a.com", "title": "A"},
            {"url": "https://z.com", "title": "Z2"},
            {"url": "https://m.com", "title": "M"},
        ]
        result = dedupe_by_url(items)
        assert len(result) == 3
        assert result[0]["url"] == "https://z.com"
        assert result[1]["url"] == "https://a.com"
        assert result[2]["url"] == "https://m.com"

    def test_empty_list(self):
        """Empty item list."""
        result = dedupe_by_url([])
        assert len(result) == 0


class TestRankNews:
    """rank_news: a month in ten stories — every topic, the whole month, best picks first."""

    @staticmethod
    def _month(fields=("vietnam", "finance", "entertainment")):
        """Two stories per topic per day, newest day first — the order cards.json gives."""
        return [{"title": f"{f}-{d:02}-{n}", "url": f"https://{f}/{d}/{n}", "_field": f, "_date": f"2026-11-{d:02}"}
                for d in range(30, 0, -1) for f in fields for n in range(2)]

    def test_every_topic_is_present(self):
        titles = [x["title"] for x in rank_news(self._month(), top_n=6)]
        assert {t.split("-")[0] for t in titles} == {"vietnam", "finance", "entertainment"}

    def test_covers_both_halves_of_the_month(self):
        """The published rollups held only days 1-3; newest-only would be as lopsided."""
        days = [int(x["title"].split("-")[1]) for x in rank_news(self._month(), top_n=10)]
        assert sum(d <= 15 for d in days) == 5 and sum(d > 15 for d in days) == 5

    def test_prefers_stories_the_weekly_digest_picked(self):
        picked = {"https://vietnam/20/1", "https://finance/3/0"}
        out = rank_news(self._month(), top_n=3, picked=picked)
        assert [x["title"] for x in out[:2]] == ["vietnam-20-1", "finance-03-0"]

    def test_single_topic_still_fills_the_list(self):
        assert len(rank_news(self._month(("gaming",)), top_n=5)) == 5

    def test_helper_fields_dropped(self):
        """Fields starting with _ are dropped."""
        items = [
            {"title": "News", "tag": "hot", "_date": "2024-01-01", "_internal": "data"},
        ]
        result = rank_news(items)
        assert "_date" not in result[0]
        assert "_internal" not in result[0]
        assert "title" in result[0]

    def test_top_n_limit(self):
        """Only top N items returned (default 10)."""
        items = [{"title": f"Item {i}", "tag": "api", "_date": "2024-01-01"} for i in range(15)]
        result = rank_news(items, top_n=10)
        assert len(result) == 10

    def test_custom_top_n(self):
        """Custom top_n parameter."""
        items = [{"title": f"Item {i}", "tag": "api", "_date": "2024-01-01"} for i in range(5)]
        result = rank_news(items, top_n=3)
        assert len(result) == 3

    def test_fewer_items_than_top_n(self):
        """Fewer items than top_n returns all."""
        items = [
            {"title": "A", "tag": "hot", "_date": "2024-01-01"},
            {"title": "B", "tag": "api", "_date": "2024-01-02"},
        ]
        result = rank_news(items, top_n=10)
        assert len(result) == 2

    def test_empty_list(self):
        """Empty item list."""
        result = rank_news([])
        assert len(result) == 0


class TestRankRepos:
    """rank_repos: verdict=yes first, then by stars (parsed from '12K+')."""

    def test_verdict_ranking(self):
        """Repos ranked by verdict (yes < maybe < skip)."""
        items = [
            {"url": "https://skip.com", "verdict": "skip", "stars": "1K"},
            {"url": "https://yes.com", "verdict": "yes", "stars": "100"},
            {"url": "https://maybe.com", "verdict": "maybe", "stars": "500"},
        ]
        result = rank_repos(items)
        assert result[0]["verdict"] == "yes"
        assert result[1]["verdict"] == "maybe"
        assert result[2]["verdict"] == "skip"

    def test_stars_ranking_within_verdict(self):
        """Within same verdict, rank by stars (descending)."""
        items = [
            {"url": "https://a.com", "verdict": "yes", "stars": "500"},
            {"url": "https://b.com", "verdict": "yes", "stars": "1K"},
            {"url": "https://c.com", "verdict": "yes", "stars": "100"},
        ]
        result = rank_repos(items)
        # 1K > 500 > 100
        assert result[0]["stars"] == "1K"
        assert result[1]["stars"] == "500"
        assert result[2]["stars"] == "100"

    def test_stars_parsing_k_suffix(self):
        """Stars with K suffix parsed (1K = 1000)."""
        items = [
            {"url": "https://a.com", "verdict": "yes", "stars": "10K"},
            {"url": "https://b.com", "verdict": "yes", "stars": "5K"},
        ]
        result = rank_repos(items)
        assert result[0]["stars"] == "10K"
        assert result[1]["stars"] == "5K"

    def test_stars_parsing_k_plus_suffix(self):
        """Stars with K+ suffix parsed."""
        items = [
            {"url": "https://a.com", "verdict": "yes", "stars": "10K+"},
            {"url": "https://b.com", "verdict": "yes", "stars": "5K+"},
        ]
        result = rank_repos(items)
        assert result[0]["stars"] == "10K+"

    def test_stars_parsing_no_suffix(self):
        """Stars without suffix (plain number)."""
        items = [
            {"url": "https://a.com", "verdict": "yes", "stars": "1000"},
            {"url": "https://b.com", "verdict": "yes", "stars": "500"},
        ]
        result = rank_repos(items)
        assert result[0]["stars"] == "1000"

    def test_stars_parsing_invalid(self):
        """Invalid stars string defaults to 0."""
        items = [
            {"url": "https://a.com", "verdict": "yes", "stars": "invalid"},
            {"url": "https://b.com", "verdict": "yes", "stars": "100"},
        ]
        result = rank_repos(items)
        # 100 > 0, so b comes first
        assert result[0]["stars"] == "100"

    def test_missing_stars(self):
        """Missing stars defaults to 0."""
        items = [
            {"url": "https://a.com", "verdict": "yes"},
            {"url": "https://b.com", "verdict": "yes", "stars": "100"},
        ]
        result = rank_repos(items)
        assert result[0]["stars"] == "100"

    def test_helper_fields_dropped(self):
        """Fields starting with _ are dropped."""
        items = [
            {"url": "https://a.com", "verdict": "yes", "stars": "100", "_rank": "internal"},
        ]
        result = rank_repos(items)
        assert "_rank" not in result[0]
        assert "url" in result[0]

    def test_top_n_limit(self):
        """Only top N repos returned (default 8)."""
        items = [{"url": f"https://{i}.com", "verdict": "yes", "stars": f"{i*100}"} for i in range(15)]
        result = rank_repos(items, top_n=8)
        assert len(result) == 8

    def test_custom_top_n(self):
        """Custom top_n parameter."""
        items = [{"url": f"https://{i}.com", "verdict": "yes", "stars": f"{i*100}"} for i in range(5)]
        result = rank_repos(items, top_n=3)
        assert len(result) == 3

    def test_empty_list(self):
        """Empty repo list."""
        result = rank_repos([])
        assert len(result) == 0

    def test_missing_verdict_key(self):
        """Items without verdict key get priority 3 (skip)."""
        items = [
            {"url": "https://no-verdict.com", "stars": "1K"},
            {"url": "https://yes.com", "verdict": "yes", "stars": "100"},
        ]
        result = rank_repos(items)
        assert result[0]["verdict"] == "yes"


class TestRollupKeepsFullerMonth:
    """cards.json holds 32 days, so a late rebuild of a month sees only its last days."""

    @staticmethod
    def _run(monkeypatch, tmp_path, oldest, stored):
        monkeypatch.chdir(tmp_path)
        (tmp_path / "monthly.json").write_text(json.dumps(stored), encoding="utf-8")
        cards = [{"date": "2026-11-30", "tech": [{"title": "late", "url": "https://late"}]}, {"date": oldest, "tech": []}]
        (tmp_path / "cards.json").write_text(json.dumps(cards), encoding="utf-8")
        monkeypatch.setattr("sys.argv", ["x", "--backfill", "2026-11"])
        monkeypatch.setattr(generate_monthly, "batch_check_urls", lambda urls: dict.fromkeys(urls, True))
        generate_monthly.main()
        return json.loads((tmp_path / "monthly.json").read_text(encoding="utf-8"))[0]["topNews"]

    FULL = [{"monthLabel": "Tháng 11/2026", "fromDate": "2026-11-01", "topNews": [{"title": "whole month"}]}]

    def test_partial_window_keeps_the_stored_month(self, monkeypatch, tmp_path):
        assert self._run(monkeypatch, tmp_path, "2026-11-28", self.FULL) == [{"title": "whole month"}]

    def test_full_window_replaces_it(self, monkeypatch, tmp_path):
        assert self._run(monkeypatch, tmp_path, "2026-11-01", self.FULL)[0]["title"] == "late"

    def test_partial_window_is_better_than_no_month(self, monkeypatch, tmp_path):
        assert self._run(monkeypatch, tmp_path, "2026-11-28", [])[0]["title"] == "late"
