"""Dates and shapes the digest must survive: month rollover, New Year week label,
Vietnam time without a tz database, malformed LLM items."""
from datetime import date, datetime, timedelta
from unittest.mock import patch

import card_pipeline
import generate_card
import generate_weekly
from time_utils import VN_TZ, now_vn


def test_vn_time_is_utc_plus_7():
    assert now_vn().utcoffset() == timedelta(hours=7)


def test_first_of_month_run_keeps_the_whole_previous_month():
    """The monthly rollup reads cards.json right after the morning run on the 1st."""
    days = [date(2026, 12, 31) - timedelta(i) for i in range(40)]
    cards = [{"date": d.isoformat(), "tech": [{}]} for d in days]
    now = datetime(2027, 1, 1, 9, 5, tzinfo=VN_TZ)
    with patch("generate_card.write_cards_file"):
        kept = generate_card.update_cards_file(cards, {"date": "2027-01-01"}, "2027-01-01", now)
    december = [c["date"] for c in kept if c["date"].startswith("2026-12")]
    assert len(december) == 31
    assert kept[-1]["date"] >= "2026-11-30"      # still a rolling window


def test_week_label_uses_the_iso_year():
    """Sunday 2027-01-03 closes ISO week 53 of 2026."""
    assert generate_weekly.week_label_for(datetime(2027, 1, 3, 9, tzinfo=VN_TZ)) == "Tuần 53/2026"
    assert generate_weekly.week_label_for(datetime(2026, 12, 20, 9, tzinfo=VN_TZ)) == "Tuần 51/2026"


def test_malformed_items_do_not_cost_the_other_topics():
    card = {"tech": ["no news today", None, {"title": None, "url": None}, {"title": 9, "url": "https://t"},
                     {"title": "x", "url": ["https://t"]}, {"title": "T", "url": "https://t"}],
            "finance": [{"title": "F", "url": "https://f"}]}
    out = card_pipeline.validate_card(card, ["tech", "finance"], [], {"https://t", "https://f"})
    assert [x["title"] for x in out["tech"]] == ["T"]
    assert [x["title"] for x in out["finance"]] == ["F"]


def test_malformed_weekly_items_are_dropped():
    weekly = {"highlights": ["text", {"title": "H", "url": "https://h"}], "topRepos": None, "topGaming": []}
    with patch("generate_weekly.batch_check_urls", return_value={"https://h": True}):
        out = generate_weekly.validate_weekly_card(weekly)
    assert [x["title"] for x in out["highlights"]] == ["H"]
    assert out["topRepos"] == []
