#!/usr/bin/env bash
# Put the plugins Claude may use into <dir> and print one path per line. They come from
# Anthropic's public repo at a fixed commit; only their skills are used, no MCP servers.
# A failed download prints nothing: Claude then answers without them.
set -uo pipefail
dir=$1
commit=cda82fc853026cda5cfac488ea6d931cf5c89859
plugins=(design product-management productivity data)
{
  mkdir -p "$dir" && cd "$dir" && git init -q &&
    git remote add origin https://github.com/anthropics/knowledge-work-plugins &&
    git sparse-checkout set "${plugins[@]}" &&
    timeout 60 git fetch -q --depth 1 origin "$commit" && git checkout -q FETCH_HEAD
} >&2 || exit 0
for p in "${plugins[@]}"; do echo "$PWD/$p"; done
