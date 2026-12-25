#!/usr/bin/env bash
# Commit generated data files and push them to main.
# Usage: commit-push.sh <commit label> <file>...
set -euo pipefail
label="$1"; shift
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git config user.name "github-actions[bot]"
git add "$@"
git diff --staged --quiet || git commit -m "$label $(TZ='Asia/Ho_Chi_Minh' date '+%Y-%m-%d')"
# A code push may have landed meanwhile — never lose the card.
git pull --rebase origin main
git push
