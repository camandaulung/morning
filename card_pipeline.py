"""Shared card-generation pipeline steps used by BOTH the morning flow
(generate_card.py) and the evening flow (evening_update.py): fetch web
context, call the LLM + parse, HEAD-check/validate URLs, dedup vs recent
window, write cards.json. generate_items() chains them. Split out so evening_update.py doesn't need to
import the __main__ script module — see H1-style convention."""
import json
import re
import unicodedata

from digest_utils import (
    batch_check_urls, validate_news_items, validate_repo_items,
    is_duplicate_title, list_item_fields, build_dedup_index, DEDUP_DAYS,
    get_recent_titles, get_recent_urls, get_recent_titles_by_field, get_all_urls,
)
from jina_fetch import fetch_topic_context, parallel_map
from llm_client import call_llm
from json_extract import parse_llm_json, salvage_fields
from latest_utils import write_latest_file
from prompt_builder import build_daily_prompt
from time_utils import timed

DAY_NAMES = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"]
GROUP_SIZE = 3   # topics per LLM request: the free tier allows about 20 requests a day per model


def sanitize_reader_detail(item: dict) -> dict:
    """Discard unusable reader detail while preserving backward compatibility.

    Missing detail is allowed for historical cards. New LLM output that merely
    repeats desc is cleared so the UI can label it honestly as a summary fallback.
    """
    desc = str(item.get("desc") or "").strip()
    detail = str(item.get("detail") or "").strip()
    if not detail:
        item.pop("detail", None)
        return item

    def tokens(value: str) -> set[str]:
        folded = unicodedata.normalize("NFD", value.casefold())
        folded = "".join(char for char in folded if unicodedata.category(char) != "Mn")
        return set(re.findall(r"\w+", folded, flags=re.UNICODE))

    if desc and detail.casefold().startswith(desc.casefold()):
        detail = detail[len(desc):].lstrip(" .,:;–—-")

    sentence_count = len([part for part in re.split(r"[.!?]+(?:\s|$)", detail) if part.strip()])
    if sentence_count < 3 or sentence_count > 5:
        item.pop("detail", None)
        return item

    desc_tokens, detail_tokens = tokens(desc), tokens(detail)
    overlap = len(desc_tokens & detail_tokens) / max(1, len(desc_tokens | detail_tokens))
    if detail.casefold() == desc.casefold() or overlap >= 0.85:
        item.pop("detail", None)
    else:
        item["detail"] = detail
    return item


def fetch_contexts(topics: dict, month_year: str,
                   exclude_urls: set[str] | None = None) -> tuple[dict, set[str], dict]:
    """Fetch pre-search web context per topic.
    Returns (topic_contexts, trusted_urls, image_map).
    - trusted_urls = union of REAL URLs from RSS/Jina/GitHub fetch layer across all
      topics — passed downstream to validate_card so known-real URLs skip the
      HEAD-check (some sites like vnexpress.net block bot HEAD/GET and would otherwise
      be false-negative "dropped as dead").
    - image_map = {article_url: thumbnail_url} union across topics, applied by
      enrich_images() after validate/dedup."""
    topic_contexts = {}
    trusted_urls: set[str] = set()
    image_map: dict = {}

    def fetch_one(entry):
        key, topic = entry
        try:
            return fetch_topic_context(topic, month_year, exclude_urls)
        except Exception as e:  # one topic's fetch must not take the others down
            print(f"::warning::Fetch crashed for topic {key}: {e}")
            return "", set(), {}

    # Topics fetch concurrently (each fans out its own queries/feeds); results are
    # merged in config order so prompts and "first image wins" stay deterministic.
    results = parallel_map(fetch_one, topics.items(), max_workers=len(topics) or 1)
    for key, (ctx, urls, images) in zip(topics, results):
        topic_contexts[key] = ctx
        trusted_urls |= urls
        for u, img in images.items():
            image_map.setdefault(u, img)  # first non-empty wins
    return topic_contexts, trusted_urls, image_map


def empty_card(date_str: str, day_label: str, date_label: str, output_fields: list) -> dict:
    c = {"date": date_str, "dayLabel": day_label, "dateLabel": date_label}
    for f in output_fields:
        c[f] = []
    return c


def generate_group(prompt: str, fields: list) -> dict:
    """One LLM request for a few topics → {field: items}. A field that is missing or
    broken comes back empty; the others survive."""
    text = call_llm(prompt)
    data = parse_llm_json(text) if text else None
    if text and data is None:
        data = salvage_fields(text, fields)
        print(f"::warning::Unparseable LLM JSON for {fields} ({len(text)} chars, tail: {text[-120:]!r}) — "
              f"kept {list(data)}")
    return {f: items if isinstance(items := (data or {}).get(f), list) else [] for f in fields}


def generate_card_in_groups(topics: dict, prompt_for, date_str: str, day_label: str, date_label: str) -> dict:
    """Topics go to the LLM GROUP_SIZE at a time, in config order, so the most important
    ones get the daily quota first. A failure only empties its own group.
    prompt_for(group) -> prompt string."""
    card = empty_card(date_str, day_label, date_label, [])
    entries = list(topics.items())
    for i in range(0, len(entries), GROUP_SIZE):
        group = dict(entries[i:i + GROUP_SIZE])
        fields = [t["output_field"] for t in group.values()]
        try:
            items = generate_group(prompt_for(group), fields)
        except Exception as e:  # never let one group kill the card
            print(f"::warning::Topics {list(group)} generation crashed: {e}")
            items = {f: [] for f in fields}
        for key, field in zip(group, fields):
            if items[field]:
                print(f"  [topic] {key}: {len(items[field])} raw items")
            else:
                print(f"::warning::LLM returned 0 items for topic {key} ({field})")
        card.update(items)
    return card


def validate_card(card_json: dict, output_fields: list, repo_fields: list,
                   trusted_urls: set) -> dict:
    """HEAD-check URLs in parallel, drop dead/invalid items. URLs already known real
    (trusted_urls, sourced directly from RSS/Jina/GitHub fetch layer) skip HEAD-check
    entirely — avoids false-negative drops + saves requests."""
    print("Step 3: HEAD-checking URLs...")
    all_urls = []
    for f in output_fields:
        card_json[f] = [x for x in card_json.get(f) or [] if isinstance(x, dict)
                        and isinstance(x.get("url"), str) and isinstance(x.get("title") or x.get("name"), str)]
        all_urls += [x.get("url", "") for x in card_json[f]]
    untrusted_urls = [u for u in all_urls if u and u not in trusted_urls]
    live_map = batch_check_urls(untrusted_urls)
    live_count = sum(1 for v in live_map.values() if v)
    print(f"  {live_count}/{len(live_map)} untrusted URLs are live "
          f"({len(trusted_urls)} trusted URLs skip-checked)")

    for f in output_fields:
        if f in repo_fields:
            card_json[f] = validate_repo_items(card_json.get(f, []), live_map, trusted_urls)
        else:
            items = validate_news_items(card_json.get(f, []), live_map, trusted_urls)
            card_json[f] = [sanitize_reader_detail(item) for item in items]
    return card_json


def dedup_card(card_json: dict, output_fields: list, recent_urls: set,
                recent_norms: set, recent_tokens: list) -> dict:
    """Drop items duplicate vs last DEDUP_DAYS: by URL exact + normalized/token-overlap title."""
    removed_url = removed_title = 0
    for f in output_fields:
        kept = []
        for x in card_json.get(f, []):
            url = (x.get("url") or "").strip()
            if url and url in recent_urls:
                removed_url += 1
                print(f"  [dedup:url]   drop {f}: {x.get('title') or x.get('name','')[:60]}")
                continue
            title = x.get("title") or x.get("name") or ""
            if is_duplicate_title(title, recent_norms, recent_tokens):
                removed_title += 1
                print(f"  [dedup:title] drop {f}: {title[:60]}")
                continue
            kept.append(x)
        card_json[f] = kept
    if removed_url or removed_title:
        print(f"Dedup: dropped {removed_url} by URL + {removed_title} by title (window {DEDUP_DAYS} days)")
    return card_json


def enrich_images(card_json: dict, output_fields: list, image_map: dict) -> dict:
    """Attach a thumbnail URL to each item whose article URL is in image_map.
    Runs AFTER validate/dedup (both keep the `image` field untouched). Never
    overwrites an image the LLM/source already provided; items with no match stay
    imageless → frontend renders its monogram fallback. Topic-agnostic."""
    if not image_map:
        return card_json
    attached = 0
    for f in output_fields:
        for x in card_json.get(f, []):
            if not isinstance(x, dict) or x.get("image"):
                continue
            img = image_map.get((x.get("url") or "").strip())
            if img:
                x["image"] = img
                attached += 1
    if attached:
        print(f"Images: attached {attached} thumbnails from feed media tags")
    return card_json


def write_cards_file(cards: list, path: str = "cards.json") -> None:
    """Write the full cards list as-is (no filtering/reordering) — used by the
    evening flow which mutates cards[0] in place instead of inserting a new card."""
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cards, f, ensure_ascii=False, indent=2)
    write_latest_file(cards, path)


def generate_items(config: dict, topics: dict, cards: list, now) -> tuple[dict, int]:
    """fetch → LLM → validate → dedup → thumbnails for `topics`. Dedup covers the last
    DEDUP_DAYS days plus everything already on today's card. Returns (card holding the
    new items, number of items the LLM returned before any filter)."""
    date_str   = now.strftime("%Y-%m-%d")
    date_label = now.strftime("%d/%m/%Y")
    day_label  = DAY_NAMES[now.weekday()]
    output_fields = [t["output_field"] for t in topics.values()]
    repo_fields   = [t["output_field"] for t in topics.values() if t.get("data_source") == "github_api"]

    today = [c for c in cards if c.get("date") == date_str]
    recent_titles = get_recent_titles(cards, date_str, now, days=DEDUP_DAYS)
    recent_titles += [x["title"] for c in today for f in list_item_fields(c)
                      for x in c[f] if isinstance(x, dict) and x.get("title")]
    recent_urls = get_recent_urls(cards, date_str, now, days=DEDUP_DAYS) | get_all_urls(today)
    recent_norms, recent_tokens = build_dedup_index(recent_titles)
    print(f"Dedup: {DEDUP_DAYS} days + today | {len(recent_titles)} titles, {len(recent_urls)} URLs")

    print(f"Step 1: Fetching web content for {date_str} | topics: {list(topics)}...")
    # Repos already published anywhere in the rolling window never go back to the LLM.
    with timed("fetch"):
        contexts, trusted_urls, image_map = fetch_contexts(topics, now.strftime("%B %Y"), exclude_urls=get_all_urls(cards))
    print(f"Fetch done. trusted_urls={len(trusted_urls)}")

    titles_by_field = get_recent_titles_by_field(cards, date_str, now, days=DEDUP_DAYS, include_today=True)

    def prompt_for(group):
        published = [t for topic in group.values() for t in titles_by_field.get(topic["output_field"], [])[:60]]
        return build_daily_prompt(group, published, contexts, day_label, date_label, date_str, DEDUP_DAYS,
                                  tone_guidance=config.get("tone_guidance", ""))

    print(f"Step 2: Calling the LLM, {GROUP_SIZE} topics per request...")
    with timed("llm"):
        card = generate_card_in_groups(topics, prompt_for, date_str, day_label, date_label)
    raw = sum(len(card[f]) for f in output_fields)
    with timed("validate"):
        card = validate_card(card, output_fields, repo_fields, trusted_urls)
    card = dedup_card(card, output_fields, recent_urls, recent_norms, recent_tokens)
    return enrich_images(card, output_fields, image_map), raw
