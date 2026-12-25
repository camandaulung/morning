"""Shared LLM client for the digest pipeline: Gemini first, OpenAI fallback.

The Gemini free tier allows about 20 requests a day per model and failed requests
count too, so this client never repeats a request to a model that just failed. It
walks a list of models instead, and it stops at MAX_REQUESTS per run.

Keys come from env only (GEMINI_API_KEY, OPENAI_API_KEY), never logged."""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request

from google import genai
from google.genai import types

OPENAI_URL = "https://api.openai.com/v1/chat/completions"
OPENAI_MAX_OUTPUT = 16000  # gpt-4o-mini output cap is 16384
# Requests/minute we allow ourselves (the free tier allows 5 per model). 0 = no spacing.
GEMINI_RPM = float(os.environ.get("GEMINI_RPM", "5"))
# Tried in order; each has its own daily quota. The GEMINI_MODEL env goes first if set.
GEMINI_MODELS = ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite")
MAX_REQUESTS = 12           # per run: two runs can share one daily quota window
OVERLOAD_WAIT_S = 60
HTTP_TIMEOUT_MS = 240_000

_client = None          # lazy singleton — avoids requiring GEMINI_API_KEY at import time
_sleep = time.sleep     # patched in tests
_rate_lock = threading.Lock()
_next_slot = 0.0
# State of this run (one process = one run)
_requests = 0
_retired: set = set()       # models that cannot answer any more today
_no_thinking: set = set()   # models that reject thinking_budget
_waited = False             # the one wait for an overload is spent
_gemini_exhausted = False   # account-wide: credits depleted
_openai_exhausted = False   # out of credits → stop calling it this run


def _model_chain() -> list[str]:
    return list(dict.fromkeys([os.environ.get("GEMINI_MODEL") or GEMINI_MODELS[0], *GEMINI_MODELS]))


def _gemini_client() -> genai.Client:
    global _client
    if _client is None:
        _client = genai.Client(
            api_key=os.environ["GEMINI_API_KEY"],
            http_options=types.HttpOptions(api_version="v1beta", timeout=HTTP_TIMEOUT_MS),
        )
    return _client


def _classify(e: Exception) -> str:
    """What a failed request means: 'thinking', 'credits', 'retire', 'busy' or 'other'."""
    msg = str(e).lower()
    if "thinking" in msg and ("400" in msg or "invalid_argument" in msg):
        return "thinking"
    if "402" in msg[:5] or "credits are depleted" in msg or "prepayment" in msg:
        return "credits"
    # Every 429 text mentions "plan and billing details"; only the quota id tells
    # a daily limit from a per-minute one.
    if "404" in msg[:5] or "perday" in msg or "per day" in msg:
        return "retire"
    if "timeout" in type(e).__name__.lower() or "timed out" in msg or "504" in msg[:5]:
        return "retire"
    if "503" in msg[:5] or "429" in msg[:5]:
        return "busy"
    return "other"


def _quota_brief(e: Exception) -> str:
    """'quotaId …' parts of a 429 (the useful bit is past the first 300 chars)."""
    ids = re.findall(r"quotaId['\"]?\s*[:=]\s*['\"]?([\w-]+)", str(e))
    return ", ".join(dict.fromkeys(ids)) or str(e)[:300]


def _wait_for_slot() -> None:
    """Space Gemini calls to GEMINI_RPM."""
    global _next_slot
    if GEMINI_RPM <= 0:
        return
    with _rate_lock:
        now = time.monotonic()
        wait = max(0.0, _next_slot - now)
        _next_slot = max(now, _next_slot) + 60.0 / GEMINI_RPM
    if wait:
        _sleep(wait)


def _call_gemini(prompt: str, thinking_budget: int, max_output_tokens: int, temperature: float) -> str | None:
    global _gemini_exhausted, _requests, _waited
    client = _gemini_client()
    failed: set = set()     # models that failed this call
    busy = False
    while True:
        model = next((m for m in _model_chain() if m not in _retired and m not in failed), None)
        if model is None:
            if not busy or _waited:
                return None
            _waited, busy, failed = True, False, set()
            print(f"  [gemini] every model is overloaded — waiting {OVERLOAD_WAIT_S}s, once per run")
            _sleep(OVERLOAD_WAIT_S)
            continue
        if _requests >= MAX_REQUESTS:
            print(f"::warning::Gemini request cap reached ({MAX_REQUESTS} per run)")
            return None

        config = dict(temperature=temperature, max_output_tokens=max_output_tokens)
        if model not in _no_thinking:
            config["thinking_config"] = types.ThinkingConfig(thinking_budget=thinking_budget)
        _wait_for_slot()
        _requests += 1
        try:
            response = client.models.generate_content(
                model=model, contents=prompt, config=types.GenerateContentConfig(**config))
            cand = response.candidates[0] if response.candidates else None
            parts = (cand.content.parts if cand and cand.content else None) or []
            text = "\n".join(p.text for p in parts if p.text and not getattr(p, "thought", False)).strip()
            if text:
                print(f"  [gemini] request {_requests}: {model} got {len(text)} chars")
                return text
            print(f"  [gemini] request {_requests}: {model} empty (finish: {cand.finish_reason if cand else 'none'})")
        except Exception as e:
            kind = _classify(e)
            print(f"  [gemini] request {_requests}: {model} failed ({kind}): {str(e)[:300]}")
            if kind == "thinking" and model not in _no_thinking:
                _no_thinking.add(model)
                continue
            if kind == "credits":
                _gemini_exhausted = True
                print("::warning::Gemini credits depleted — OpenAI fallback for the rest of the run")
                return None
            if kind == "retire":
                _retired.add(model)
                print(f"::warning::Gemini {model} is out for this run ({_quota_brief(e)})")
            busy = busy or kind == "busy"
        failed.add(model)


def _call_openai(prompt: str, max_output_tokens: int, temperature: float) -> str | None:
    global _openai_exhausted
    if _openai_exhausted:
        return None
    key = os.environ.get("OPENAI_API_KEY", "")
    if not key:
        print("::warning::OPENAI_API_KEY not set — no LLM fallback available")
        return None
    body = {
        "model": os.environ.get("OPENAI_FALLBACK_MODEL", "gpt-4o-mini"),
        "messages": [
            {"role": "system", "content": "Trả về đúng một object JSON hợp lệ theo yêu cầu, không markdown."},
            {"role": "user", "content": prompt},
        ],
        "temperature": temperature,
        "max_tokens": min(max_output_tokens, OPENAI_MAX_OUTPUT),
        "response_format": {"type": "json_object"},
    }
    req = urllib.request.Request(
        OPENAI_URL,
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", "authorization": f"Bearer {key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            data = json.loads(resp.read())
        choice = data["choices"][0]
        text = (choice["message"]["content"] or "").strip()
        print(f"  [openai] fallback got {len(text)} chars (finish: {choice.get('finish_reason')})")
        if choice.get("finish_reason") == "length":
            print(f"::warning::OpenAI fallback output truncated at {body['max_tokens']} tokens")
        return text or None
    except urllib.error.HTTPError as e:
        body_txt = e.read()[:300]
        if e.code == 429 and (b"insufficient_quota" in body_txt or b"credit_balance" in body_txt):
            _openai_exhausted = True
            print("::warning::OpenAI fallback out of credits — skipping it for the rest of the run")
        else:
            print(f"::warning::OpenAI fallback HTTP {e.code}: {body_txt!r}")
    except Exception as e:
        print(f"::warning::OpenAI fallback error: {e}")
    return None


def call_llm(
    prompt: str,
    thinking_budget: int = 2048,
    max_output_tokens: int = 32768,   # 8192 truncated the 7-topic JSON mid-way → parse fail → empty card
    temperature: float = 0.3,
) -> str | None:
    """The model's text, or None when no provider answered."""
    if not _gemini_exhausted and os.environ.get("GEMINI_API_KEY"):
        text = _call_gemini(prompt, thinking_budget, max_output_tokens, temperature)
        if text:
            return text
    return _call_openai(prompt, max_output_tokens, temperature)
