"""claude_enrich: what goes to Claude, what may come back onto the card, and that a
failure never costs the digest. The CLI and URL checks are faked."""
import json
import subprocess
from datetime import datetime

import pytest

import card_pipeline
import claude_enrich as ce
from time_utils import VN_TZ

NOW = datetime(2026, 12, 31, 9, 0, tzinfo=VN_TZ)
GOOD = "Doanh thu đạt 12 tỷ đồng trong quý ba. Công ty mở thêm 40 cửa hàng. Kế hoạch năm sau là 60 điểm bán."
CONFIG = {"topics": {
    "tech": {"output_field": "tech", "prompt_instruction": "tin", "schema": "{}"},
    "gamedev": {"output_field": "gamedev", "data_source": "github_api", "prompt_instruction": "repo", "schema": "{}"},
}}


def _card(**kw):
    return {"date": "2026-12-31", "tech": [{"title": "Tin A", "desc": "Mô tả ngắn", "url": "https://x/a"}],
            "gamedev": [{"title": "o/r", "url": "https://github.com/o/r", "detail": GOOD}], **kw}


@pytest.fixture(autouse=True)
def live_urls(monkeypatch):
    monkeypatch.setattr(card_pipeline, "batch_check_urls", lambda urls: {u: "dead" not in u for u in urls})


def _row(i=0, detail=GOOD, read=True):
    return {"items": [{"id": i, "read_source": read, "detail": detail}]}


def test_thinnest_items_come_first():
    items = [{"url": "1", "detail": "có 5 số"}, {"url": "2", "detail": "không có số"}, {"url": "3"}]
    assert [x["url"] for x in ce.pick_items({"t": items}, ["t"], 2)] == ["3", "2"]


def test_detail_is_taken_over():
    batch = [{"desc": "Mô tả", "detail": "cũ"}]
    assert ce.apply_details(batch, _row()) == 1
    assert batch[0]["detail"] == GOOD


@pytest.mark.parametrize("answer", [
    None, {}, _row(read=False), _row(i=9), _row(i=-1), _row(detail=""), _row(detail="Chỉ một câu."),
    _row(detail=GOOD + " Xem https://evil.example"), _row(detail=GOOD.replace("12", "<b>12</b>")),
])
def test_unusable_answer_keeps_the_old_detail(answer):
    batch = [{"desc": "Mô tả", "detail": "cũ"}]
    assert ce.apply_details(batch, answer) == 0
    assert batch[0]["detail"] == "cũ"


def test_found_topics_pass_url_check_and_dedup():
    card = _card(gamedev=[])
    old = {"date": "2026-12-05", "gamedev": [{"title": "old/repo", "url": "https://github.com/old/repo"}]}
    repo = lambda n: {"title": n, "desc": "d", "url": f"https://github.com/{n}"}
    answer = {"gamedev": [repo("new/tool"), repo("old/repo"), repo("dead/one"), {"title": "blog", "url": "https://x/b"}]}
    assert ce.add_topics(card, {"g": CONFIG["topics"]["gamedev"]}, answer, [card, old], NOW) == 1
    assert [x["title"] for x in card["gamedev"]] == ["new/tool"]


def test_only_empty_topics_are_searched(monkeypatch):
    asked = []
    monkeypatch.setattr(ce, "ask_claude", lambda p, schema: asked.append(schema) or None)
    assert ce.enrich(CONFIG, [_card(gamedev=[])], NOW) is False
    assert sorted(list(s["properties"]) for s in asked) == [["gamedev"], ["items"]]


@pytest.mark.parametrize("cards", [[], [_card(morningNotified=True)]])
def test_no_unsent_card_costs_nothing(monkeypatch, cards):
    monkeypatch.setattr(ce, "ask_claude", lambda *a: pytest.fail("called"))
    assert ce.enrich(CONFIG, cards, NOW) is False


def test_other_secrets_do_not_reach_the_cli(monkeypatch):
    for k in ("ANTHROPIC_API_KEY", "TELEGRAM_BOT_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"):
        monkeypatch.setenv(k, "x")
    env = ce.child_env()
    assert "CLAUDE_CODE_OAUTH_TOKEN" in env and "PATH" in {k.upper() for k in env}
    assert "ANTHROPIC_API_KEY" not in env and "TELEGRAM_BOT_TOKEN" not in env


@pytest.mark.parametrize("stdout", ["", "not json", json.dumps({"is_error": True, "result": "limit"}),
                                    json.dumps({"result": "no structured output"})])
def test_cli_failures_return_none(monkeypatch, stdout):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 1, stdout, ""))
    assert ce.ask_claude("p", {}) is None


def test_cli_timeout_and_missing_cli_return_none(monkeypatch):
    for error in (subprocess.TimeoutExpired("claude", 1), FileNotFoundError("claude")):
        def run(*a, _e=error, **k):
            raise _e
        monkeypatch.setattr(subprocess, "run", run)
        assert ce.ask_claude("p", {}) is None


def test_crash_leaves_cards_file_alone(monkeypatch):
    def boom(*a):
        raise RuntimeError("x")
    monkeypatch.setattr(ce, "enrich", boom)
    monkeypatch.setattr(ce, "write_cards_file", lambda *a: pytest.fail("written"))
    ce.main()
