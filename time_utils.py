"""Timezone helper — Vietnam time (UTC+7).
Single source of truth for tz setup (was copy-pasted in generate_card.py,
generate_weekly.py, generate_monthly.py — see H3)."""
import os
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone


@contextmanager
def timed(label: str):
    """Print how long a pipeline step took — `[timing] fetch: 12.3s` in the job log."""
    start = time.perf_counter()
    try:
        yield
    finally:
        print(f"[timing] {label}: {time.perf_counter() - start:.1f}s")

VN_TZ = timezone(timedelta(hours=7))   # Vietnam has no DST, so no tz database needed


def now_vn() -> datetime:
    """Current datetime in VN_TZ."""
    return datetime.now(VN_TZ)


# VN hours in which a run may publish: [start, end)
RUN_WINDOWS = {"morning": (8, 21), "evening": (21, 24)}


def in_run_window(mode: str, now: datetime) -> bool:
    """GitHub starts cron runs up to many hours late: "evening" updates went out at
    noon and used up the 22h slot (2026-12-08..16). A late scheduled run stays quiet;
    manual runs and the Worker's on-time dispatch are not limited here."""
    start, end = RUN_WINDOWS[mode]
    return os.environ.get("GITHUB_EVENT_NAME") != "schedule" or start <= now.hour < end
