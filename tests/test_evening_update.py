"""run_morning / run_evening: which topics a run asks for, what lands on today's card
and which flags it leaves. generate_items (network + LLM) and the file write are faked."""
from datetime import datetime

import pytest

import evening_update
import generate_card
from time_utils import VN_TZ, in_run_window

NOW = datetime(2026, 12, 25, 22, 0, tzinfo=VN_TZ)
TODAY = "2026-12-25"
TOPICS = {k: {"output_field": k} for k in ("vietnam", "tech", "finance")}


def _item(title):
    return {"title": title, "url": f"https://x/{title}"}


@pytest.fixture
def pipeline(monkeypatch):
    """Fake generate_items: answers from `reply` and records the topics asked for."""
    class P:
        reply, raw, asked, writes = {}, None, [], 0
    p = P()
    p.asked = []

    def fake(config, topics, cards, now):
        p.asked.append(list(topics))
        card = {"date": TODAY, **{f: [_item(t) for t in p.reply.get(f, [])] for f in topics}}
        return card, p.raw if p.raw is not None else sum(map(len, p.reply.values()))

    def write(cards, *a):
        p.writes += 1
    for module in (evening_update, generate_card):
        monkeypatch.setattr(module, "generate_items", fake)
        monkeypatch.setattr(module, "write_cards_file", write)
    return p


class TestMorning:
    def test_creates_the_card(self, pipeline):
        pipeline.reply = {"vietnam": ["v"], "tech": ["t"]}
        cards = generate_card.run_morning({}, TOPICS, [{"date": "2026-12-24"}], NOW)
        assert [c["date"] for c in cards] == [TODAY, "2026-12-24"]

    def test_complete_card_costs_no_request(self, pipeline):
        card = {"date": TODAY, **{f: [_item(f)] for f in TOPICS}}
        generate_card.run_morning({}, TOPICS, [card], NOW)
        assert pipeline.asked == [] and pipeline.writes == 0

    def test_later_run_fills_only_the_empty_topics(self, pipeline):
        """12-24: the quota ran out half way and the card stayed half empty all day."""
        card = {"date": TODAY, "vietnam": [_item("v")], "tech": [], "finance": []}
        pipeline.reply = {"tech": ["t"]}
        generate_card.run_morning({}, TOPICS, [card], NOW)
        assert pipeline.asked == [["tech", "finance"]]
        assert card["vietnam"] == [_item("v")] and card["tech"] == [_item("t")]

    def test_items_filled_after_the_digest_wait_for_the_evening_message(self, pipeline):
        card = {"date": TODAY, "vietnam": [_item("v")], "tech": [], "finance": [], "morningNotified": True}
        pipeline.reply = {"tech": ["t"]}
        generate_card.run_morning({}, TOPICS, [card], NOW)
        assert card["tech"][0]["addedEvening"] is True

    def test_fill_that_finds_nothing_is_not_a_failure(self, pipeline):
        card = {"date": TODAY, "vietnam": [_item("v")], "tech": [], "finance": [_item("f")]}
        generate_card.run_morning({}, TOPICS, [card], NOW)
        assert pipeline.writes == 0

    def test_no_items_at_all_fails_the_job_and_writes_nothing(self, pipeline):
        with pytest.raises(SystemExit):
            generate_card.run_morning({}, TOPICS, [], NOW)
        assert pipeline.writes == 0


class TestEvening:
    def test_appends_new_items_and_keeps_the_morning_ones(self, pipeline):
        card = {"date": TODAY, "vietnam": [_item("v")], "tech": [_item("t")], "finance": [_item("f")]}
        pipeline.reply = {"tech": ["t2"]}
        assert evening_update.run_evening({}, TOPICS, [card], NOW) is True
        assert card["tech"] == [_item("t"), {**_item("t2"), "addedEvening": True}]
        assert card["eveningDone"] is True

    def test_topics_the_morning_missed_go_first(self, pipeline):
        card = {"date": TODAY, "vietnam": [_item("v")], "tech": [], "finance": []}
        pipeline.reply = {"tech": ["t"]}
        evening_update.run_evening({}, TOPICS, [card], NOW)
        assert pipeline.asked == [["tech", "finance", "vietnam"]]

    def test_already_done(self, pipeline):
        assert evening_update.run_evening({}, TOPICS, [{"date": TODAY, "eveningDone": True}], NOW) is False
        assert pipeline.asked == []

    @pytest.mark.parametrize("cards", [[], [{"date": "2026-12-24", "tech": []}]])
    def test_no_morning_card_builds_the_full_one(self, pipeline, cards):
        """22-25/12: the morning failed, and the evening then skipped the day as well."""
        pipeline.reply = {"vietnam": ["v"], "tech": ["t"]}
        written = []
        with pytest.MonkeyPatch.context() as m:
            m.setattr(evening_update, "write_cards_file", written.append)
            assert evening_update.run_evening({}, TOPICS, cards, NOW) is True
        assert written[0][0]["date"] == TODAY and written[0][0]["eveningDone"] is True
        assert written[0][0]["vietnam"] == [_item("v")]

    def test_rerun_after_midnight_leaves_the_new_day_to_the_morning(self, pipeline):
        """Re-running a failed 22h job at 00:30 would send tomorrow's card as "the morning
        failed", and its flags would then silence the real 9h digest."""
        cards = [{"date": "2026-12-24", "vietnam": [_item("v")]}]
        pipeline.reply = {"tech": ["t"]}
        assert evening_update.run_evening({}, TOPICS, cards, NOW.replace(hour=0, minute=30)) is False
        assert pipeline.asked == [] and pipeline.writes == 0

    def test_llm_outage_leaves_the_day_open(self, pipeline):
        card = {"date": TODAY, "vietnam": [_item("v")]}
        with pytest.raises(SystemExit):
            evening_update.run_evening({}, TOPICS, [card], NOW)
        assert "eveningDone" not in card and pipeline.writes == 0

    def test_everything_already_published_is_done(self, pipeline):
        """The LLM answered and dedup removed it all: a quiet evening, not an outage."""
        card = {"date": TODAY, "vietnam": [_item("v")]}
        pipeline.raw = 7
        assert evening_update.run_evening({}, TOPICS, [card], NOW) is True
        assert card["eveningDone"] is True


@pytest.mark.parametrize("mode,hour,runs", [
    ("evening", 3, False), ("evening", 12, False), ("evening", 22, True), ("evening", 23, True),
    ("morning", 9, True), ("morning", 15, True), ("morning", 22, False), ("morning", 3, False)])
def test_late_github_cron_stays_quiet(monkeypatch, mode, hour, runs):
    now = NOW.replace(hour=hour)
    monkeypatch.setenv("GITHUB_EVENT_NAME", "schedule")
    assert in_run_window(mode, now) is runs
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    assert in_run_window(mode, now) is True
