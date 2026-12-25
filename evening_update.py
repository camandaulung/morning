"""Evening update flow (22h VN, RUN_MODE=evening) — appends fresh items to today's
card. If the morning run failed and there is no card, it builds the full card instead.
Safe to run twice: cards[0]["eveningDone"] stops the second run."""
from card_pipeline import generate_items, write_cards_file
from digest_utils import list_item_fields
from generate_card import run_morning
from time_utils import RUN_WINDOWS


def run_evening(config: dict, topics: dict, cards: list, now) -> bool:
    """Append new items to cards[0], tagged addedEvening=True. Returns False if there
    is nothing to do. Exits 1, leaving the day open for a retry, if the LLM
    returned nothing at all."""
    date_str = now.strftime("%Y-%m-%d")

    if not cards or cards[0].get("date") != date_str:
        if now.hour < RUN_WINDOWS["morning"][0]:    # a 22h job that was re-run after midnight
            print(f"{date_str} has just begun — its card belongs to the morning run, skip")
            return False
        print("No card for today — building the full card")
        cards = run_morning(config, topics, cards, now)
        cards[0]["eveningDone"] = True
        write_cards_file(cards)
        return True
    card = cards[0]
    if card.get("eveningDone"):
        print("Evening update already done for today — skip")
        return False

    # Topics the morning could not fill go first, in case the quota runs out again.
    topics = dict(sorted(topics.items(), key=lambda kv: bool(card.get(kv[1]["output_field"]))))
    fresh, raw = generate_items(config, topics, cards, now)
    if not raw:
        print(f"::error::Evening update for {date_str}: the LLM returned no items — not marking it done.")
        raise SystemExit(1)

    added = 0
    for f in list_item_fields(fresh):
        for x in fresh[f]:
            x["addedEvening"] = True
        card.setdefault(f, []).extend(fresh[f])
        added += len(fresh[f])

    card["eveningDone"] = True
    write_cards_file(cards)
    print(f"Evening update done! {added} new items merged into {date_str}")
    return True
