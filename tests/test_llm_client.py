import io
import json
import urllib.error

import pytest

import llm_client

MAIN, SECOND, LITE, OLD_LITE = llm_client.GEMINI_MODELS

PER_DAY = ("429 RESOURCE_EXHAUSTED. You exceeded your current quota, please check your plan and billing details. "
           "'quotaId': 'GenerateRequestsPerDayPerProjectPerModel-FreeTier'")
PER_MINUTE = ("429 RESOURCE_EXHAUSTED. You exceeded your current quota, please check your plan and billing details. "
              "'quotaId': 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', 'retryDelay': '7s'")
BUSY = "503 UNAVAILABLE. This model is currently experiencing high demand."
GONE = "404 NOT_FOUND. models/x is not found for API version v1beta"
NO_CREDIT = "402 RESOURCE_EXHAUSTED. prepayment credits are depleted"


class _FakeResp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class _Gemini:
    """generate_content that fails per model, recording every request."""
    def __init__(self, fail=lambda model, config: None, text='{"tech": [1]}'):
        self.fail, self.text, self.calls = fail, text, []

    def generate_content(self, model, contents, config):
        self.calls.append(model)
        err = self.fail(model, config)
        if isinstance(err, Exception):
            raise err
        if err:
            raise Exception(err)
        part = type("P", (), {"text": self.text, "thought": False})()
        cand = type("C", (), {"content": type("X", (), {"parts": [part]})(), "finish_reason": "STOP"})()
        return type("R", (), {"candidates": [cand]})()


@pytest.fixture
def run(monkeypatch):
    """A fresh pipeline run: no model state, no real sleep, OpenAI answers."""
    monkeypatch.setenv("GEMINI_API_KEY", "g")
    monkeypatch.setenv("OPENAI_API_KEY", "o")
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.setattr(llm_client, "GEMINI_RPM", 0)
    monkeypatch.setattr(llm_client, "_retired", set())
    monkeypatch.setattr(llm_client, "_no_thinking", set())
    monkeypatch.setattr(llm_client, "_requests", 0)
    monkeypatch.setattr(llm_client, "_waited", False)
    monkeypatch.setattr(llm_client, "_gemini_exhausted", False)
    monkeypatch.setattr(llm_client, "_openai_exhausted", False)

    class Run:
        sleeps, openai = [], []

        def gemini(self, *a, **k):
            models = _Gemini(*a, **k)
            monkeypatch.setattr(llm_client, "_gemini_client", lambda: type("Cl", (), {"models": models})())
            return models
    r = Run()
    r.sleeps, r.openai = [], []
    monkeypatch.setattr(llm_client, "_sleep", r.sleeps.append)

    def fake_urlopen(req, timeout=0):
        r.openai.append(json.loads(req.data))
        return _FakeResp(json.dumps({"choices": [{"message": {"content": '{"tech": []}'}}]}).encode())
    monkeypatch.setattr(llm_client.urllib.request, "urlopen", fake_urlopen)
    return r


def test_success_costs_one_request(run):
    g = run.gemini()
    assert llm_client.call_llm("JSON please") == '{"tech": [1]}'
    assert g.calls == [MAIN] and run.openai == []


@pytest.mark.parametrize("error", [GONE, PER_DAY, TimeoutError("The read operation timed out")])
def test_a_model_that_cannot_answer_today_costs_one_request_per_run(run, error):
    """On 2026-12-25 one dead model name took 42 requests in a single run."""
    g = run.gemini(lambda m, c: error if m == MAIN else None)
    for _ in range(3):
        assert llm_client.call_llm("x") == '{"tech": [1]}'
    assert g.calls == [MAIN, SECOND, SECOND, SECOND]
    assert run.sleeps == []


@pytest.mark.parametrize("error", [BUSY, PER_MINUTE])
def test_overload_moves_on_at_once_but_only_for_this_call(run, error):
    """Failed requests count toward the 20 a day, so a busy model is not asked again and again."""
    g = run.gemini(lambda m, c: error if m == MAIN else None)
    llm_client.call_llm("x")
    llm_client.call_llm("y")
    assert g.calls == [MAIN, SECOND, MAIN, SECOND]
    assert run.sleeps == []


def test_all_models_overloaded_waits_once_per_run(run):
    g = run.gemini(lambda m, c: BUSY if len(g.calls) <= 4 else None)
    assert llm_client.call_llm("x") == '{"tech": [1]}'
    assert g.calls == [MAIN, SECOND, LITE, OLD_LITE, MAIN]
    assert run.sleeps == [llm_client.OVERLOAD_WAIT_S]

    g.fail = lambda m, c: BUSY
    assert llm_client.call_llm("y") == '{"tech": []}'          # no second wait: straight to OpenAI
    assert run.sleeps == [llm_client.OVERLOAD_WAIT_S]


def test_requests_per_run_are_capped(run):
    """The evening run and the next 9h run share one daily quota."""
    g = run.gemini(lambda m, c: BUSY)
    for _ in range(10):
        llm_client.call_llm("x")
    assert len(g.calls) == llm_client.MAX_REQUESTS <= 12


def test_depleted_credit_is_account_wide(run):
    g = run.gemini(lambda m, c: NO_CREDIT)
    assert llm_client.call_llm("x") == '{"tech": []}'
    llm_client.call_llm("y")
    assert g.calls == [MAIN]
    assert run.openai[0]["model"] == "gpt-4o-mini"
    assert run.openai[0]["max_tokens"] == 16000                # capped from the default 32768


def test_every_model_retired_goes_to_openai(run):
    g = run.gemini(lambda m, c: PER_DAY)
    assert llm_client.call_llm("x") == '{"tech": []}'
    llm_client.call_llm("y")
    assert len(g.calls) == 4 and len(run.openai) == 2


def test_empty_answer_tries_the_next_model(run):
    g = run.gemini(text="")
    llm_client.call_llm("x")
    assert g.calls == [MAIN, SECOND, LITE, OLD_LITE]


def test_thinking_rejection_is_remembered_per_model(run):
    rejected = "400 INVALID_ARGUMENT. thinking_budget is not supported for this model; use thinking_level"
    g = run.gemini(lambda m, c: rejected if c.thinking_config is not None else None)
    assert llm_client.call_llm("x") == '{"tech": [1]}'
    assert llm_client.call_llm("y") == '{"tech": [1]}'
    assert g.calls == [MAIN, MAIN, MAIN]
    assert llm_client._no_thinking == {MAIN}


def test_gemini_model_env_goes_first(run, monkeypatch):
    monkeypatch.setenv("GEMINI_MODEL", "gemini-9")
    g = run.gemini(lambda m, c: GONE if m == "gemini-9" else None)
    llm_client.call_llm("x")
    assert g.calls == ["gemini-9", MAIN]


def test_client_uses_the_beta_api_with_a_timeout(monkeypatch):
    """SDK 3.x defaults to API v1, where the model aliases return 404, and to no timeout,
    which left two runs hanging for 6 hours."""
    seen = {}
    monkeypatch.setenv("GEMINI_API_KEY", "g")
    monkeypatch.setattr(llm_client, "_client", None)
    monkeypatch.setattr(llm_client.genai, "Client", lambda **kw: seen.update(kw))
    llm_client._gemini_client()
    assert seen["http_options"].api_version == "v1beta"
    assert 60_000 <= seen["http_options"].timeout <= 600_000   # milliseconds


def test_no_keys_returns_none(run, monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY")
    run.gemini(lambda m, c: PER_DAY)
    assert llm_client.call_llm("x") is None


def test_quota_brief_extracts_quota_ids():
    e = Exception("429 ... 'quotaId': 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' ... quotaId: X-1")
    assert llm_client._quota_brief(e) == "GenerateRequestsPerDayPerProjectPerModel-FreeTier, X-1"


def test_wait_for_slot_spaces_calls(monkeypatch):
    sleeps = []
    monkeypatch.setattr(llm_client, "_sleep", sleeps.append)
    monkeypatch.setattr(llm_client, "GEMINI_RPM", 6)       # 10s apart
    monkeypatch.setattr(llm_client, "_next_slot", 0.0)
    monkeypatch.setattr(llm_client.time, "monotonic", lambda: 100.0)
    llm_client._wait_for_slot()
    llm_client._wait_for_slot()
    llm_client._wait_for_slot()
    assert sleeps == [10.0, 20.0]


def test_openai_out_of_credits_is_called_once_per_run(run, monkeypatch):
    calls = []

    def no_credit(req, timeout=0):
        calls.append(1)
        raise urllib.error.HTTPError("u", 429, "x", {}, io.BytesIO(b'{"error":{"type":"insufficient_quota","code":"credit_balance_exhausted"}}'))
    monkeypatch.setattr(llm_client.urllib.request, "urlopen", no_credit)
    monkeypatch.setattr(llm_client, "_gemini_exhausted", True)
    assert llm_client.call_llm("a") is None
    assert llm_client.call_llm("b") is None
    assert len(calls) == 1
