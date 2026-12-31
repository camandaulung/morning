#!/usr/bin/env bash
# Tests for the parts of the repo that differ from <base ref>. Usage: edit-check.sh <base ref>
set -euo pipefail
changed=$(git diff --name-only "$1")
if grep -qE '\.(py|json|txt)$' <<<"$changed"; then
  pip install -q -r requirements.txt -r requirements-dev.txt
  python -m pytest -q tests
fi
if grep -q '^bot/' <<<"$changed"; then
  (cd bot && npm ci --silent && npx tsc --noEmit && npx vitest run)
fi
if grep -qE '^[^/]+\.(js|mjs|css|html)$|^package' <<<"$changed"; then
  npm ci --include=dev --silent && npm run build
fi
