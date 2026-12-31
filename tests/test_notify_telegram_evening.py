"""Test notify-telegram.py evening mode — collect_evening_items (addedEvening
filter) + build_evening_message (None when nothing new, grouped output otherwise)
+ choose_message, mark_notified and main (who gets what, and only once)."""
import json
import os
import sys
import importlib.util
from datetime import datetime

import pytest

from time_utils import VN_TZ

os.environ["TELEGRAM_BOT_TOKEN"] = "dummy_token"

spec = importlib.util.spec_from_file_location(
    "notify_telegram_evening",
    "/".join(__file__.split("\\")[:-2]) + "/notify-telegram.py",
)
notify_telegram = importlib.util.module_from_spec(spec)

original_exit = sys.exit
sys.exit = lambda x=0: None
try:
    spec.loader.exec_module(notify_telegram)
finally:
    sys.exit = original_exit


class TestCollectEveningItems:
    """collect_evening_items: only items with addedEvening=true + title + url."""

    def test_only_evening_items_returned(self):
        card = {
            "date": "2026-07-15",
            "tech": [
                {"title": "Morning item", "url": "https://a.com"},
                {"title": "Evening item", "url": "https://b.com", "addedEvening": True},
            ],
        }
        result = notify_telegram.collect_evening_items(card)
        assert len(result) == 1
        assert result[0][1]["title"] == "Evening item"

    def test_no_evening_items(self):
        card = {"tech": [{"title": "Morning item", "url": "https://a.com"}]}
        assert notify_telegram.collect_evening_items(card) == []

    def test_skips_items_missing_url(self):
        card = {"tech": [{"title": "No url", "addedEvening": True}]}
        assert notify_telegram.collect_evening_items(card) == []

    def test_multiple_fields(self):
        card = {
            "tech": [{"title": "T1", "url": "https://a.com", "addedEvening": True}],
            "finance": [{"title": "F1", "url": "https://b.com", "addedEvening": True}],
        }
        result = notify_telegram.collect_evening_items(card)
        assert len(result) == 2


class TestBuildEveningMessage:
    """build_evening_message: None when nothing new; grouped-by-topic HTML otherwise."""

    def test_returns_none_when_no_new_items(self):
        card = {"date": "2026-07-15", "dateLabel": "15/07/2026",
                 "tech": [{"title": "Morning item", "url": "https://a.com"}]}
        assert notify_telegram.build_evening_message(card) is None

    def test_returns_message_with_evening_items(self):
        card = {
            "date": "2026-07-15", "dateLabel": "15/07/2026",
            "tech": [
                {"title": "Morning item", "url": "https://a.com"},
                {"title": "Evening item", "url": "https://b.com", "addedEvening": True},
            ],
        }
        msg = notify_telegram.build_evening_message(card)
        assert msg is not None
        assert "Cập nhật tối" in msg
        assert "Evening item" in msg
        assert "https://b.com" in msg
        assert "Morning item" not in msg  # only evening-added items included

    def test_empty_card_returns_none(self):
        assert notify_telegram.build_evening_message({"date": "2026-07-15"}) is None


class TestMarkNotified:
    """mark_notified: the send-once flags must reach both files the site and CI read."""

    def test_flags_land_in_both_files_without_reformatting(self, tmp_path):
        path = tmp_path / "cards.json"
        cards = [{"date": "2026-07-26", "title": "Tin tiếng Việt"}]
        notify_telegram.mark_notified(cards, ["morningNotified", "eveningNotified"], str(path))
        text = path.read_text(encoding="utf-8")
        assert "Tin tiếng Việt" in text and '\n    "date"' in text     # same format as write_cards_file
        latest = json.loads((tmp_path / "latest.json").read_text(encoding="utf-8"))
        for stored in (json.loads(text), latest):
            assert stored[0]["morningNotified"] is True and stored[0]["eveningNotified"] is True


def _card(tech=3, finance=3, evening=0, **flags):
    def items(field, n, **extra):
        return [{"title": f"{field}{i}", "url": f"https://{field}/{i}{len(extra)}", **extra} for i in range(n)]
    return {"date": "2026-12-25", "dateLabel": "25/12/2026", "dayLabel": "Thứ Sáu",
            "tech": items("tech", tech) + items("late", evening, addedEvening=True),
            "finance": items("finance", finance), **flags}


class TestChooseMessage:
    """At most two messages a day, and every reader gets the full card once."""

    def test_morning_digest_is_sent_once(self):
        msg, flags = notify_telegram.choose_message(_card(), "morning")
        assert "tech0" in msg and flags == ["morningNotified"]
        assert notify_telegram.choose_message(_card(morningNotified=True), "morning") == (None, [])

    def test_morning_waits_for_a_card_worth_reading(self):
        """A quota failure can leave 1-2 items; a later run fills the card, then it goes out."""
        assert notify_telegram.choose_message(_card(tech=2, finance=2), "morning")[0] is None
        assert notify_telegram.choose_message(_card(tech=9, finance=0), "morning")[0] is None

    def test_evening_after_a_digest_sends_only_the_new_items(self):
        msg, flags = notify_telegram.choose_message(_card(evening=1, morningNotified=True), "evening")
        assert "late0" in msg and "tech0" not in msg and flags == ["eveningNotified"]
        assert notify_telegram.choose_message(_card(morningNotified=True), "evening")[0] is None

    def test_evening_without_a_digest_sends_the_whole_card(self):
        """22-25/12: no digest at 9h, and readers got nothing all day."""
        msg, flags = notify_telegram.choose_message(_card(tech=1, finance=1, evening=1), "evening")
        assert "tech0" in msg and "late0" in msg and "bản đầy đủ" in msg
        assert flags == ["morningNotified", "eveningNotified"]

    def test_second_evening_run_sends_nothing(self):
        card = _card(evening=2, morningNotified=True, eveningNotified=True)
        assert notify_telegram.choose_message(card, "evening") == (None, [])


class TestMain:
    """What actually leaves the machine: send_chunk is the only network call."""

    @staticmethod
    def _run(monkeypatch, tmp_path, card, mode, hour, ok=True, event="workflow_dispatch", chats=("1", "2")):
        sent = []

        def send_chunk(chat, text):
            sent.append(chat)
            if isinstance(ok, Exception):
                raise ok
            return ok

        monkeypatch.chdir(tmp_path)
        monkeypatch.setenv("GITHUB_EVENT_NAME", event)
        monkeypatch.setattr(notify_telegram, "MODE", mode)
        monkeypatch.setattr(notify_telegram, "card", card)
        monkeypatch.setattr(notify_telegram, "cards", [card])
        monkeypatch.setattr(notify_telegram, "CHAT_IDS", list(chats))
        monkeypatch.setattr(notify_telegram, "now_vn", lambda: datetime(2026, 12, 25, hour, 30, tzinfo=VN_TZ))
        monkeypatch.setattr(notify_telegram, "send_chunk", send_chunk)
        notify_telegram.main()
        return sent

    def test_two_runs_send_one_digest(self, monkeypatch, tmp_path):
        card = _card()
        assert self._run(monkeypatch, tmp_path, card, "morning", 9) == ["1", "2"]
        assert self._run(monkeypatch, tmp_path, card, "morning", 15) == []

    def test_total_failure_exits_1_and_stays_open_for_a_retry(self, monkeypatch, tmp_path):
        card = _card()
        with pytest.raises(SystemExit):
            self._run(monkeypatch, tmp_path, card, "morning", 9, ok=False)
        assert "morningNotified" not in card and not (tmp_path / "cards.json").exists()

    @pytest.mark.parametrize("mode,hour", [("evening", 12), ("evening", 3), ("morning", 22)])
    def test_late_cron_sends_nothing(self, monkeypatch, tmp_path, mode, hour):
        """GitHub ran "evening" jobs at 12:30 and 03:29 VN."""
        assert self._run(monkeypatch, tmp_path, _card(evening=2), mode, hour, event="schedule") == []

    def test_yesterdays_card_is_never_sent(self, monkeypatch, tmp_path):
        assert self._run(monkeypatch, tmp_path, {**_card(), "date": "2026-12-24"}, "morning", 9) == []

    @pytest.mark.parametrize("ok", [True, False, OSError("HTTP Error 403: Forbidden")])
    def test_log_never_shows_a_chat_id(self, monkeypatch, tmp_path, capsys, ok):
        """The repo is public, so anyone can read the Actions log."""
        chats = ("555000111", "555000222")
        try:
            self._run(monkeypatch, tmp_path, _card(), "morning", 9, ok=ok, chats=chats)
        except SystemExit:
            pass
        log = capsys.readouterr().out
        assert "Total:" in log
        assert not [c for c in chats if c in log]

    @pytest.mark.parametrize("mode,hour", [("morning", 9), ("evening", 22)])
    def test_group_replaces_private_messages(self, monkeypatch, tmp_path, mode, hour):
        monkeypatch.setattr(notify_telegram, "group_chat", lambda: "-100")
        assert self._run(monkeypatch, tmp_path, _card(evening=2), mode, hour) == ["-100"]

    def test_group_failure_never_goes_private(self, monkeypatch, tmp_path):
        monkeypatch.setattr(notify_telegram, "group_chat", lambda: "-100")
        card, sent = _card(), []
        monkeypatch.setattr(notify_telegram, "send_all", lambda ids, chunks: sent.extend(ids) or 0)
        with pytest.raises(SystemExit):
            self._run(monkeypatch, tmp_path, card, "morning", 9)
        assert sent == ["-100"] and "morningNotified" not in card

    def test_unreachable_bot_never_goes_private(self, monkeypatch, tmp_path):
        def down(*a, **k):
            raise OSError("down")
        monkeypatch.setenv("DIGEST_CHAT_URL", "https://bot.test/digest-chat")
        monkeypatch.setattr(notify_telegram.urllib.request, "urlopen", down)
        monkeypatch.setattr(notify_telegram.time, "sleep", lambda s: None)
        monkeypatch.setattr(notify_telegram, "send_all", lambda *a: pytest.fail("sent"))
        with pytest.raises(SystemExit):
            self._run(monkeypatch, tmp_path, _card(), "morning", 9)
