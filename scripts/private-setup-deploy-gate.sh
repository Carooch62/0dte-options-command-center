#!/usr/bin/env bash
# Dashboard-only deploys must not provision or change Robinhood bindings.
# Preserve the existing setup behavior for manual deploys and changes to
# the files that actually own private connection configuration.
set -u
event="${1:-}"
before="${2:-}"
after="${3:-}"
if [[ "$event" == "workflow_dispatch" ]]; then echo true; exit 0; fi
if [[ "$event" != "push" || ! "$before" =~ ^[0-9a-f]{40}$ || ! "$after" =~ ^[0-9a-f]{40}$ ]]; then
  echo false; exit 0
fi
if ! git cat-file -e "${before}^{commit}" 2>/dev/null; then
  if ! git fetch --no-tags --depth=1 origin "$before" >/dev/null 2>&1; then
    echo false; exit 0
  fi
fi
if ! git cat-file -e "${after}^{commit}" 2>/dev/null; then echo false; exit 0; fi
if git diff --quiet "$before" "$after" -- \
  scripts/setup-robinhood-client.mjs scripts/worker-setup-readiness.mjs \
  robinhood-live.js plaid-sync.js wrangler.toml; then
  echo false
else
  result=$?
  if [[ "$result" -eq 1 ]]; then echo true; else echo false; fi
fi
