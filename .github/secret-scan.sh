#!/usr/bin/env bash
# Reads text on stdin and fails if it holds a credential or, for this public repo, an
# email address or a Telegram chat id. Prints only the kind of match, never the value.
set -uo pipefail
text=$(cat)
bad=0
check() { if grep -qP -- "$2" <<<"$text"; then echo "found: $1"; bad=1; fi; }
check "Telegram bot token" '\b\d{8,10}:AA[\w-]{33}'
check "API key" '\bsk-[\w-]{20,}|AIza[\w-]{35}|\bjina_\w{30,}|\bAKIA[0-9A-Z]{16}\b'
check "GitHub token" '\bgh[pousr]_\w{36}|github_pat_\w{40,}'
check "private key" '-----BEGIN [A-Z ]*PRIVATE KEY'
# Emails and chat ids only matter in this public repo.
[ "${TARGET:-camandaulung/morning}" = camandaulung/morning ] || exit $bad
check "email address" '[\w.+-]+@(?!github\.com|users\.noreply\.github\.com|anthropic\.com|example\.|test\.)[\w-]+\.(com|vn|net|org|io|dev)\b'
check "Telegram chat id" '(?i)chat_?ids?["\x27\s:=\[]{1,6}-?(?!1{9}|2{9})\d{8,}'
exit $bad
