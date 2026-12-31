#!/usr/bin/env bash
# Send stdin as plain text to the chat that started this run. The id is read from the
# event file so it never shows up in the public log.
set -euo pipefail
chat=$(jq -r '.inputs.chat_id' "$GITHUB_EVENT_PATH")
jq -Rs --arg chat "$chat" '{chat_id: $chat, text: .[0:3900], disable_web_page_preview: true}' |
  curl -sS -m 20 -o /dev/null -w 'telegram: %{http_code}\n' -H 'content-type: application/json' -d @- \
    "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage"
