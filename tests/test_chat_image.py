"""chat_image: which OpenAI call is made, where the picture goes, and that a failure is
told to the chat but not to the public log. No network."""
import base64
import importlib.util
import io
import json
import urllib.error
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("chat_image", Path(__file__).parents[1] / ".github" / "chat_image.py")
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)


@pytest.fixture
def run(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "t")

    def go(use_photo, photo=b"JPEG", openai_error=None):
        sent = []

        def urlopen(req, timeout):
            sent.append((req.full_url, req.data, dict(req.headers)))
            if "openai" in req.full_url:
                if openai_error:
                    raise urllib.error.HTTPError(req.full_url, 400, "bad", {}, io.BytesIO(json.dumps({"error": {"message": openai_error}}).encode()))
                return io.BytesIO(json.dumps({"data": [{"b64_json": base64.b64encode(b"PNG!").decode()}]}).encode())
            return io.BytesIO(b'{"ok": true}')
        monkeypatch.setattr(ci.urllib.request, "urlopen", urlopen)
        event, result, jpg, why = (tmp_path / n for n in ("e.json", "r.json", "p.jpg", "why.txt"))
        event.write_text(json.dumps({"inputs": {"chat_id": "-5", "message_id": "7"}}), encoding="utf-8")
        result.write_text(json.dumps({"structured_output": {"reply": "x", "image": {"prompt": "mèo đội nón", "use_photo": use_photo}}}), encoding="utf-8")
        if photo:
            jpg.write_bytes(photo)
        code = ci.main(*map(str, (event, result, jpg, why)))
        return code, sent, why.read_text(encoding="utf-8") if why.exists() else ""
    return go


def test_edits_the_photo_and_replies_with_it(run):
    code, sent, why = run(True)
    assert (code, why) == (0, "")
    assert sent[0][0].endswith("/images/edits") and b"JPEG" in sent[0][1] and "mèo đội nón".encode() in sent[0][1]
    assert sent[1][0].endswith("/sendPhoto") and b"PNG!" in sent[1][1] and b"-5" in sent[1][1] and b'"message_id": 7' in sent[1][1]


@pytest.mark.parametrize("use_photo, photo", [(False, b"JPEG"), (True, None)])
def test_draws_from_scratch(run, use_photo, photo):
    code, sent, _ = run(use_photo, photo)
    assert code == 0
    assert sent[0][0].endswith("/images/generations")
    assert json.loads(sent[0][1]) == {"model": ci.MODEL, "prompt": "mèo đội nón"}


def test_failure_goes_to_the_chat_only(run, capsys):
    code, sent, why = run(False, openai_error="Billing hard limit")
    assert code == 1 and len(sent) == 1
    assert "Billing hard limit" in why
    assert capsys.readouterr().out == "image: failed\n"
