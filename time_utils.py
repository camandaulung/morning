"""Timezone helper — Vietnam time (UTC+7).
Single source of truth for tz setup (was copy-pasted in generate_card.py,
generate_weekly.py, generate_monthly.py — see H3)."""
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
