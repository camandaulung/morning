#!/usr/bin/env python3
"""Daily morning digest generator — orchestrator: load config → fetch context →
build prompt → call Gemini (fallback Google Search) → parse → validate → dedup →
write cards.json. CI (morning.yml) calls this file directly — keep entry name.

RUN_MODE env var ("morning"|"evening", default "morning") selects the flow:
  - morning: original behavior — new card for today (this file, main_morning()).
  - evening: appends fresh items to today's existing card (22h VN update).
    Implemented in evening_update.py; shared pipeline steps (fetch/Gemini/
    validate/dedup/write) live in card_pipeline.py so both flows reuse them."""
import json
import os
from datetime import datetime, timedelta

from digest_utils import (get_recent_titles, get_recent_urls, get_recent_titles_by_field,
                          get_all_urls, build_dedup_index, DEDUP_DAYS)
from card_pipeline import fetch_contexts, generate_card_per_topic, validate_card, dedup_card, enrich_images, write_cards_file
from prompt_builder import build_daily_prompt
from time_utils import now_vn, timed

DAY_NAMES = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"]
KEEP_DAYS = 32   # the run on the 1st must still hold all of last month for the monthly rollup
RUN_MODE = os.environ.get("RUN_MODE", "morning")


def load_config(path: str = "config.json") -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_cards(path: str = "cards.json") -> list:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def update_cards_file(cards: list, card_json: dict, date_str: str, now: datetime,
                       path: str = "cards.json") -> list:
    """Rolling KEEP_DAYS window; replace today's entry if already present.
    M6 guard: skip cards with missing/malformed date instead of crashing."""
    cards = [c for c in cards if c.get("date") != date_str]
    cutoff = (now - timedelta(days=KEEP_DAYS)).date()
    kept = []
    for c in cards:
        d = c.get("date")
        if not d:
            continue
        try:
            card_date = datetime.strptime(d, "%Y-%m-%d").date()
        except ValueError:
            continue
        if card_date >= cutoff:
            kept.append(c)
    kept.insert(0, card_json)
    write_cards_file(kept, path)
    return kept


def main_morning():
    config = load_config()
    topics = {k: v for k, v in config["topics"].items() if v.get("enabled", True)}
    cards = load_cards()

    now = now_vn()
    date_str   = now.strftime("%Y-%m-%d")
    date_label = now.strftime("%d/%m/%Y")
    day_label  = DAY_NAMES[now.weekday()]
    month_year = now.strftime("%B %Y")

    recent_titles = get_recent_titles(cards, date_str, now, days=DEDUP_DAYS)
    recent_urls   = get_recent_urls(cards, date_str, now, days=DEDUP_DAYS)
    recent_norms, recent_tokens = build_dedup_index(recent_titles)
    print(f"Dedup window: {DEDUP_DAYS} days | {len(recent_titles)} recent titles, {len(recent_urls)} recent URLs")

    print(f"Generating card for {date_str} | topics: {list(topics.keys())}...")
    print("Step 1: Fetching web content...")
    # Repos already published anywhere in the 30-day window never go back to the LLM.
    with timed("fetch"):
        topic_contexts, trusted_urls, image_map = fetch_contexts(topics, month_year, exclude_urls=get_all_urls(cards))
    has_data = bool(trusted_urls)
    print(f"Fetch done. has_data={has_data} trusted_urls={len(trusted_urls)}")

    output_fields = [t["output_field"] for t in topics.values() if t.get("output_field")]
    repo_fields   = [t["output_field"] for t in topics.values() if t.get("data_source") == "github_api"]

    titles_by_field = get_recent_titles_by_field(cards, date_str, now, days=DEDUP_DAYS)

    def prompt_for(key, topic):
        return build_daily_prompt(
            {key: topic}, titles_by_field.get(topic["output_field"], []), topic_contexts,
            day_label, date_label, date_str, DEDUP_DAYS,
            tone_guidance=config.get("tone_guidance", ""),
        )

    print(f"Step 2: Calling LLM per topic ({len(topics)} topics)...")
    with timed("llm"):
        card_json = generate_card_per_topic(topics, topic_contexts, prompt_for, date_str, day_label, date_label)
    raw_summary = " ".join(f"{fld}:{len(card_json.get(fld,[]))}" for fld in output_fields)
    with timed("validate"):
        card_json = validate_card(card_json, output_fields, repo_fields, trusted_urls)
    card_json = dedup_card(card_json, output_fields, recent_urls, recent_norms, recent_tokens)
    card_json = enrich_images(card_json, output_fields, image_map)

    summary = " ".join(f"{fld}:{len(card_json.get(fld,[]))}" for fld in output_fields)
    # An empty morning card used to be committed and the run stayed green while
    # notify silently skipped it (3 days of no digest, 2026-10-23..25). Fail the
    # job instead: GitHub emails the owner, the next run retries (the guard only
    # skips cards that have items), and the Worker 22h watchdog alerts on Telegram.
    if not any(card_json.get(f) for f in output_fields):
        print(f"::error::Morning card for {date_str} has 0 items after validation ({summary}; before validation: {raw_summary}) — not writing it.")
        raise SystemExit(1)

    cards = update_cards_file(cards, card_json, date_str, now)
    print(f"Done! {len(cards)} cards | {summary}")


def main():
    with timed(f"total ({RUN_MODE})"):
        _run()


def _run():
    if RUN_MODE == "evening":
        from evening_update import run_evening
        config = load_config()
        topics = {k: v for k, v in config["topics"].items() if v.get("enabled", True)}
        cards = load_cards()
        run_evening(config, topics, cards, now_vn())
    else:
        main_morning()


if __name__ == "__main__":
    main()
