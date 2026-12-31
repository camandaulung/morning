#!/usr/bin/env python3
"""Push morning/evening digest to Telegram channel. Topic-agnostic — reads config.json for section labels."""
import json, os, sys, time, urllib.request, urllib.parse
from digest_utils import list_item_fields
from latest_utils import write_latest_file
from time_utils import in_run_window, now_vn

BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
PAGE_URL  = "https://camandaulung.github.io/morning"
MODE      = os.environ.get("RUN_MODE", "morning")   # "morning" or "evening"

if not BOT_TOKEN:
    print("TELEGRAM_BOT_TOKEN not set — skipping notification")
    sys.exit(0)

with open("cards.json", "r", encoding="utf-8") as f:
    cards = json.load(f)
if not cards:
    print("No cards found — skipping notification")
    sys.exit(0)

try:
    with open("config.json", "r", encoding="utf-8") as f:
        config = json.load(f)
except FileNotFoundError:
    config = {"topics": {}, "site": {}, "telegram": {}}

card       = cards[0]
site       = config.get("site", {})
site_title = site.get("title", "Morning Digest")
topics     = config.get("topics", {})

# Chat IDs come from the env (comma-separated): the repo is public, so they are not in config.json.
env_ids = [x.strip() for x in os.environ.get("TELEGRAM_CHAT_IDS", "").split(",") if x.strip()]
config_ids = config.get("telegram", {}).get("chat_ids", []) or []
CHAT_IDS = env_ids or config_ids


def section_meta(field: str) -> tuple[str, str]:
    """Return (emoji, section_label) for a field. Fallback: guess from field name."""
    for t in topics.values():
        if t.get("output_field") == field:
            return t.get("emoji", "•"), t.get("section_label", field.capitalize())
    return "•", field.capitalize()


def collect_items(card: dict) -> list[tuple[str, dict]]:
    """Return [(field, item), ...] for all non-repo items with URL, in topic/config order."""
    out = []
    for field in list_item_fields(card):
        for x in card.get(field, []):
            if isinstance(x, dict) and x.get("title") and x.get("url"):
                out.append((field, x))
    return out


def html_escape(s: str) -> str:
    return (s or "").replace("&","&amp;").replace("<","&lt;").replace(">","&gt;")


def mark_notified(cards: list, flags: list, path: str = "cards.json") -> None:
    """Store the send-once flags on cards[0], in the same format as
    card_pipeline.write_cards_file. The workflow commits them after this script."""
    cards[0].update(dict.fromkeys(flags, True))
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cards, f, ensure_ascii=False, indent=2)
    write_latest_file(cards, path)   # keep latest.json in step with cards.json


def build_morning_message(card: dict, late: bool = False) -> str:
    """Full digest — sections by topic. late: sent at 22h because the morning failed."""
    if late:
        lines = [f"🌙 <b>Bản tin cả ngày</b> — <b>{card.get('dateLabel','')}</b>",
                 "Sáng nay bản tin bị lỗi, đây là bản đầy đủ.", ""]
    else:
        lines = [f"{site_title} — <b>{card.get('dateLabel','')}</b> ({card.get('dayLabel','')})", ""]

    # Sections per topic (skip if empty)
    for field in list_item_fields(card):
        arr = card.get(field, [])
        if not arr:
            continue
        emoji, label = section_meta(field)
        lines.append(f"{emoji} <b>{html_escape(label)}:</b>")
        for x in arr:
            title = html_escape(x.get("title") or x.get("name",""))
            url = x.get("url","")
            if url:
                lines.append(f"• <a href=\"{url}\">{title}</a>")
            else:
                lines.append(f"• {title}")
        lines.append("")

    lines.append(f"🔗 {PAGE_URL}")
    return "\n".join(lines)


def collect_evening_items(card: dict) -> list[tuple[str, dict]]:
    """Return [(field, item), ...] for items added by the evening update only
    (addedEvening=true), in topic/config order."""
    out = []
    for field in list_item_fields(card):
        for x in card.get(field, []):
            if isinstance(x, dict) and x.get("addedEvening") and x.get("title") and x.get("url"):
                out.append((field, x))
    return out


def build_evening_message(card: dict) -> str | None:
    """22h evening update — only items added since this morning, grouped by topic.
    Returns None when there's nothing new (caller skips sending to avoid spam)."""
    evening_items = collect_evening_items(card)
    if not evening_items:
        return None

    by_field: dict[str, list] = {}
    for field, x in evening_items:
        by_field.setdefault(field, []).append(x)

    lines = [f"🌙 <b>Cập nhật tối</b> — tin mới trong ngày — <b>{card.get('dateLabel','')}</b>", ""]
    for field in list_item_fields(card):
        arr = by_field.get(field)
        if not arr:
            continue
        emoji, label = section_meta(field)
        lines.append(f"{emoji} <b>{html_escape(label)}:</b>")
        for x in arr:
            title = html_escape(x.get("title") or x.get("name",""))
            lines.append(f"• <a href=\"{x['url']}\">{title}</a>")
        lines.append("")
    lines.append(f"🔗 {PAGE_URL}")
    return "\n".join(lines)


MIN_ITEMS, MIN_TOPICS = 5, 2   # smallest card worth a 9h message; 22h sends any size


def choose_message(card: dict, mode: str) -> tuple[str | None, list]:
    """(message, flags to store once it is sent); message is None if there is nothing to
    send. One message per slot: 9h the digest, 22h the new items — or the whole card if
    the digest never went out."""
    items = collect_items(card)
    if mode == "evening":
        if card.get("eveningNotified") or not items:
            return None, []
        if card.get("morningNotified"):
            return build_evening_message(card), ["eveningNotified"]
        return build_morning_message(card, late=True), ["morningNotified", "eveningNotified"]
    if card.get("morningNotified") or len(items) < MIN_ITEMS or len({f for f, _ in items}) < MIN_TOPICS:
        return None, []
    return build_morning_message(card), ["morningNotified"]


url      = f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage"
TG_LIMIT = 4000   # safety margin under Telegram's 4096-char hard cap per message


def split_message(text: str, limit: int = TG_LIMIT) -> list[str]:
    """Split into <=limit chunks at line boundaries so the full digest never
    exceeds Telegram's 4096 limit (a single oversized sendMessage would fail)."""
    if len(text) <= limit:
        return [text]
    chunks, cur = [], ""
    for line in text.split("\n"):
        while len(line) > limit:            # single over-long line → hard split
            if cur:
                chunks.append(cur); cur = ""
            chunks.append(line[:limit]); line = line[limit:]
        if cur and len(cur) + len(line) + 1 > limit:
            chunks.append(cur); cur = line
        else:
            cur = f"{cur}\n{line}" if cur else line
    if cur:
        chunks.append(cur)
    return chunks


def send_chunk(chat_id: str, text: str) -> bool:
    payload = urllib.parse.urlencode({
        "chat_id":    chat_id,
        "text":       text,
        "parse_mode": "HTML",
        "disable_web_page_preview": "true",
    }).encode()
    req = urllib.request.Request(url, data=payload, method="POST")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    with urllib.request.urlopen(req, timeout=10) as resp:
        return bool(json.loads(resp.read()).get("ok"))


def group_chat() -> str:
    """The group picked with /nhantin, asked from the bot; "" if nobody picked one.
    Raises when the bot cannot be asked: guessing "no group" would message people privately."""
    link = os.environ.get("DIGEST_CHAT_URL", "")
    if not link:
        return ""
    req = urllib.request.Request(link, headers={
        "X-Telegram-Bot-Api-Secret-Token": os.environ.get("TELEGRAM_WEBHOOK_SECRET", ""),
        "User-Agent": "morning-digest",
    })
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.read().decode().strip()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(5)
    return ""


def main() -> None:
    now = now_vn()
    if card.get("date") != now.strftime("%Y-%m-%d") or not in_run_window(MODE, now):
        print(f"No {MODE} message at {now:%Y-%m-%d %H:%M} VN (newest card: {card.get('date')})")
        return
    message, flags = choose_message(card, MODE)
    if message is None:
        print(f"Nothing to send for {MODE}: already sent, or not enough items")
        return

    # Send to every chat_id — split long digests into multiple messages, partial failure OK
    chunks = split_message(message)
    try:
        group = group_chat()
    except OSError as e:
        print(f"::error::Cannot ask the bot which group gets the digest: {type(e).__name__}")
        sys.exit(1)
    recipients = [group] if group else CHAT_IDS   # private only while no group is set
    if not recipients:
        print("::error::No recipients: set the ALLOWED_CHAT_IDS repo secret")
        sys.exit(1)
    ok_count = send_all(recipients, chunks)

    # If every recipient failed, the flags stay unset so a later run can deliver. One
    # failing recipient misses this digest: the healthy ones must not get it twice.
    if ok_count == 0:
        sys.exit(1)
    mark_notified(cards, flags)
    print(f"Marked {flags} in cards.json")


def send_all(chat_ids: list, chunks: list) -> int:
    """Returns how many chats got every chunk. The log is public: no ids in it."""
    ok_count = fail_count = 0
    for n, chat_id in enumerate(chat_ids, 1):
        try:
            if all(send_chunk(chat_id, c) for c in chunks):
                print(f"✓ Sent {MODE} to recipient {n} ({len(chunks)} msg)")
                ok_count += 1
            else:
                print(f"✗ recipient {n}: Telegram returned not-ok")
                fail_count += 1
        except Exception as e:
            print(f"✗ recipient {n}: {e}")
            fail_count += 1

    print(f"Total: {ok_count} ok / {fail_count} fail / {len(chat_ids)} recipients")
    return ok_count


if __name__ == "__main__":
    main()
