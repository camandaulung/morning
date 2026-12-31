#!/usr/bin/env bash
# Tests for the parts of the repo that differ from <base ref>. Usage: edit-check.sh <base ref>
set -euo pipefail
# Another repo with its own full suite: run that.
if [ -f tools/check-all.sh ]; then exec bash tools/check-all.sh; fi
changed=$(git diff --name-only "$1")
if [ -d tests ] && grep -qE '\.(py|json|txt)$' <<<"$changed"; then
  pip install -q -r requirements.txt -r requirements-dev.txt
  python -m pytest -q tests
fi
if [ -d bot ] && grep -q '^bot/' <<<"$changed"; then
  (cd bot && npm ci --silent && npx tsc --noEmit && npx vitest run)
fi
if [ -f package.json ] && grep -qE '^[^/]+\.(js|mjs|css|html)$|^package' <<<"$changed"; then
  npm ci --include=dev --silent && npm run build
fi
