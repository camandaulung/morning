#!/usr/bin/env python3
"""Daily digest generator — entry point. CI (morning.yml) calls this file directly —
keep entry name.

RUN_MODE env var ("morning"|"evening", default "morning") selects the flow:
  - morning: today's card, or the topics it still lacks (this file, run_morning()).
  - evening: appends fresh items to today's card (22h VN update), or creates it if
    the morning failed. Implemented in evening_update.py.
Shared steps (fetch/LLM/validate/dedup/write) live in card_pipeline.py."""
import json
import os
from datetime import datetime, timedelta

from digest_utils import list_item_fields
from card_pipeline import generate_items, write_cards_file
from time_utils import in_run_window, now_vn, timed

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


def run_morning(config: dict, topics: dict, cards: list, now) -> list:
    """Create today's card, or fill only the topics it still lacks (a run that hit the
    LLM quota leaves some empty). Returns the cards list."""
    date_str = now.strftime("%Y-%m-%d")
    today = next((c for c in cards if c.get("date") == date_str), None)
    missing = {k: t for k, t in topics.items() if not (today or {}).get(t["output_field"])}
    if not missing:
        print(f"Card for {date_str} already has every topic — skip")
        return cards

    card, raw = generate_items(config, missing, cards, now)
    new_items = {f: card[f] for f in list_item_fields(card) if card[f]}
    summary = " ".join(f"{f}:{len(card[f])}" for f in list_item_fields(card))
    if today and any(today[f] for f in list_item_fields(today)):
        if new_items:
            if today.get("morningNotified"):      # already sent: the 22h message carries these
                for x in (x for items in new_items.values() for x in items):
                    x["addedEvening"] = True
            today.update(new_items)
            write_cards_file(cards)
        print(f"Filled {len(new_items)} of {len(missing)} missing topics | {summary}")
        return cards

    # An empty morning card used to be committed and the run stayed green while
    # notify silently skipped it (3 days of no digest, 2026-10-23..25). Fail the
    # job instead: GitHub emails the owner, the next run retries, and the Worker
    # 22h watchdog alerts on Telegram.
    if not new_items:
        print(f"::error::Card for {date_str} has 0 items after validation ({raw} before) — not writing it.")
        raise SystemExit(1)
    cards = update_cards_file(cards, card, date_str, now)
    print(f"Done! {len(cards)} cards | {summary}")
    return cards


def main():
    with timed(f"total ({RUN_MODE})"):
        _run()


def _run():
    now = now_vn()
    if not in_run_window(RUN_MODE, now):
        print(f"Late scheduled {RUN_MODE} run at {now:%H:%M} VN — skip")
        return
    config = load_config()
    topics = {k: v for k, v in config["topics"].items() if v.get("enabled", True)}
    cards = load_cards()
    if RUN_MODE == "evening":
        from evening_update import run_evening
        run_evening(config, topics, cards, now)
    else:
        run_morning(config, topics, cards, now)


if __name__ == "__main__":
    main()
