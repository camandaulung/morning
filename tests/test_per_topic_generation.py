"""Grouped generation: a few topics per LLM request, failures stay isolated."""
import json
from datetime import datetime
from unittest.mock import patch

import card_pipeline
from dedup_utils import get_recent_titles_by_field, get_all_urls
from time_utils import VN_TZ

TOPICS = {k: {"output_field": k} for k in ("vietnam", "finance", "tech", "sports", "gaming")}


def _answer(**fields):
    return json.dumps({"date": "2026-10-26", **{f: [{"title": t, "url": "https://" + t}] for f, t in fields.items()}})


def _generate(*replies, prompt_for=lambda group: ",".join(group)):
    with patch("card_pipeline.call_llm", side_effect=replies) as llm:
        card = card_pipeline.generate_card_in_groups(TOPICS, prompt_for, "2026-10-26", "Chủ Nhật", "26/10/2026")
    return card, [c.args[0] for c in llm.call_args_list]


def test_three_topics_share_a_request_in_config_order():
    """9 topics cost 9 requests of a 20-a-day quota before; the first group is the one
    that still gets an answer when the quota is nearly gone."""
    card, prompts = _generate(_answer(vietnam="v", finance="f", tech="t"), None)
    assert prompts == ["vietnam,finance,tech", "sports,gaming"]
    assert card["vietnam"][0]["title"] == "v" and card["sports"] == [] and card["gaming"] == []
    assert card["date"] == "2026-10-26"


def test_cut_off_json_keeps_the_finished_topics():
    whole = _answer(vietnam="v", finance="f", tech="t")
    card, _ = _generate(whole[:whole.index('"tech"') + 20], _answer(sports="s", gaming="g"))
    assert [len(card[f]) for f in TOPICS] == [1, 1, 0, 1, 1]


def test_crashing_group_does_not_kill_the_card():
    def prompt_for(group):
        if "vietnam" in group:
            raise RuntimeError("boom")
        return "ok"
    card, _ = _generate(_answer(sports="s"), prompt_for=prompt_for)
    assert card["vietnam"] == [] and len(card["sports"]) == 1


def test_wrong_shape_for_one_topic_is_empty_not_fatal():
    card, _ = _generate('{"vietnam": "không có tin", "finance": [{"title": "f"}]}', None)
    assert card["vietnam"] == [] and len(card["finance"]) == 1


def test_generate_items_dedups_against_today_and_counts_raw_items():
    """The evening run must not repeat a story from this morning's card, and it must be
    able to tell "all duplicates" (raw > 0) from "the LLM is down" (raw == 0)."""
    now = datetime(2026, 10, 26, 22, tzinfo=VN_TZ)
    cards = [{"date": "2026-10-26", "tech": [{"title": "Bão số 9 đổ bộ miền Trung", "url": "https://a"}]}]
    topics = {"tech": {"output_field": "tech", "prompt_instruction": "x", "schema": "{}",
                       "min_items": 1, "max_items": 3}}
    reply = json.dumps({"tech": [{"title": "Khác hẳn", "url": "https://a"}, {"title": "Tin mới", "url": "https://b"}]})
    with patch("card_pipeline.fetch_contexts", return_value=({"tech": "ctx"}, {"https://a", "https://b"}, {})), \
         patch("card_pipeline.call_llm", return_value=reply) as llm, \
         patch("card_pipeline.enrich_images", side_effect=lambda card, *a: card):
        card, raw = card_pipeline.generate_items({}, topics, cards, now)
    assert raw == 2 and [x["url"] for x in card["tech"]] == ["https://b"]
    assert "Bão số 9 đổ bộ miền Trung" in llm.call_args.args[0]


def test_recent_titles_by_field_and_all_urls():
    now = datetime(2026, 10, 26, 9, tzinfo=VN_TZ)
    cards = [
        {"date": "2026-10-26", "tech": [{"title": "today", "url": "https://0"}]},
        {"date": "2026-10-25", "tech": [{"title": "t1", "url": "https://1"}],
         "gamedev": [{"title": "g1", "url": "https://github.com/a/b"}]},
        {"date": "2026-10-01", "tech": [{"title": "old", "url": "https://old"}]},
    ]
    assert get_recent_titles_by_field(cards, "2026-10-26", now, days=7) == {"tech": ["t1"], "gamedev": ["g1"]}
    assert get_recent_titles_by_field(cards, "2026-10-26", now, days=7, include_today=True)["tech"] == ["today", "t1"]
    assert get_all_urls(cards) == {"https://0", "https://1", "https://github.com/a/b", "https://old"}
