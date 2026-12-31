"""Draw the image Claude asked for (chat.yml) and send it to the Telegram chat.

Usage: chat_image.py <event.json> <result.json> <photo.jpg> <why.txt>
The repo and its logs are public: nothing about the request or the chat is printed. The
reason for a failure goes to why.txt, which the workflow sends to the chat.
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

MODEL = "gpt-image-2.6-flare"
OPENAI = "https://api.openai.com/v1/images/"


def multipart(fields: dict, name: str, filename: str, mime: str, data: bytes) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items()]
    parts += [f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'
              f'Content-Type: {mime}\r\n\r\n'.encode(), data, f'\r\n--{boundary}--\r\n'.encode()]
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def post(url: str, body: bytes, content_type: str, headers: dict, timeout: int) -> dict:
    req = urllib.request.Request(url, data=body, headers={"content-type": content_type, **headers})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            answer = json.load(e)
        except ValueError:
            answer = {}
        error = answer.get("error")
        reason = error.get("message") if isinstance(error, dict) else answer.get("description")
        raise RuntimeError(f"HTTP {e.code}: {reason or 'không rõ nguyên nhân'}") from None


def draw(prompt: str, photo: bytes | None, key: str) -> bytes:
    fields = {"model": MODEL, "prompt": prompt}
    if photo:
        url, (body, kind) = OPENAI + "edits", multipart(fields, "image", "photo.jpg", "image/jpeg", photo)
    else:
        url, body, kind = OPENAI + "generations", json.dumps(fields).encode(), "application/json"
    answer = post(url, body, kind, {"authorization": f"Bearer {key}"}, 240)
    return base64.b64decode(answer["data"][0]["b64_json"])


def main(event: str, result: str, photo: str, why: str) -> int:
    try:
        with open(event, encoding="utf-8") as f:
            inputs = json.load(f)["inputs"]
        with open(result, encoding="utf-8") as f:
            image = json.load(f)["structured_output"]["image"]
        source = None
        if image.get("use_photo") and os.path.exists(photo):
            with open(photo, "rb") as f:
                source = f.read()
        png = draw(image["prompt"], source, os.environ["OPENAI_API_KEY"])
        fields = {"chat_id": inputs["chat_id"]}
        if inputs.get("message_id"):
            fields["reply_parameters"] = json.dumps(
                {"message_id": int(inputs["message_id"]), "allow_sending_without_reply": True})
        body, kind = multipart(fields, "photo", "image.png", "image/png", png)
        post(f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}/sendPhoto", body, kind, {}, 60)
    except Exception as e:  # every failure must reach the chat, not the public log
        with open(why, "w", encoding="utf-8") as f:
            f.write(f"Ảnh chưa vẽ được. {type(e).__name__ if not isinstance(e, RuntimeError) else ''} {e}"[:400])
        print("image: failed")
        return 1
    print("image: sent")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:5]))
