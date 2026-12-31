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
# The reviewed one-shot pilot only adds a non-refreshing credential read and
# an atomic claim. Skip provisioning only for this exact blob transition (or
# its exact rollback), and only if all other private configuration is unchanged.
if git diff --quiet "$before" "$after" -- \
  scripts/setup-robinhood-client.mjs scripts/worker-setup-readiness.mjs plaid-sync.js wrangler.toml; then
  old_blob=$(git rev-parse "$before:robinhood-live.js" 2>/dev/null || true)
  new_blob=$(git rev-parse "$after:robinhood-live.js" 2>/dev/null || true)
  if [[ ( "$old_blob" == "83b26c4f77de38d822cacb36fcdfecf9dcc783b8" && "$new_blob" == "e2bb4f40422386d8af60995da701ef2ace8866a8" ) ||
        ( "$old_blob" == "e2bb4f40422386d8af60995da701ef2ace8866a8" && "$new_blob" == "83b26c4f77de38d822cacb36fcdfecf9dcc783b8" ) ]]; then
    echo false; exit 0
  fi
fi
# The reviewed owner-only SPY smoke adds only a non-refreshing credential
# read and an atomic one-shot claim. Do not reprovision credentials for this
# exact reviewed blob transition (or its rollback). Other changes still
# require the normal setup path.
if git diff --quiet "$before" "$after" -- \
  scripts/setup-robinhood-client.mjs scripts/worker-setup-readiness.mjs plaid-sync.js wrangler.toml; then
  old_blob=$(git rev-parse "$before:robinhood-live.js" 2>/dev/null || true)
  new_blob=$(git rev-parse "$after:robinhood-live.js" 2>/dev/null || true)
  if [[ ( "$old_blob" == "e2bb4f40422386d8af60995da701ef2ace8866a8" && "$new_blob" == "5b2c520be0c1e6c3055a7ed89c270adbab59f89a" ) ||
        ( "$old_blob" == "5b2c520be0c1e6c3055a7ed89c270adbab59f89a" && "$new_blob" == "e2bb4f40422386d8af60995da701ef2ace8866a8" ) ]]; then
    echo false; exit 0
  fi
fi

# Private setup is still required for changes to private connection code.
if git diff --quiet "$before" "$after" -- \
  scripts/setup-robinhood-client.mjs scripts/worker-setup-readiness.mjs \
  robinhood-live.js plaid-sync.js; then
  :
else
  result=$?
  if [[ "$result" -eq 1 ]]; then echo true; else echo false; fi
  exit 0
fi

if git diff --quiet "$before" "$after" -- wrangler.toml; then
  echo false; exit 0
else
  result=$?
  if [[ "$result" -ne 1 ]]; then echo false; exit 0; fi
fi

# A pure shutdown of the scheduled quote pilot must not provision credentials.
# Compare the complete file, allowing only these two true -> false replacements.
# All other Wrangler changes retain the existing private setup behavior.
if git cat-file -e "$before:wrangler.toml" 2>/dev/null &&
   git cat-file -e "$after:wrangler.toml" 2>/dev/null &&
   [[ $(git show "$before:wrangler.toml" | grep -Fxc 'ROBINHOOD_UNATTENDED_CONFIRMED = "true"') == 1 ]] &&
   [[ $(git show "$before:wrangler.toml" | grep -Fxc 'WATCH_QUOTE_PILOT_ENABLED = "true"') == 1 ]]; then
  if cmp -s <(git show "$before:wrangler.toml" | sed \
       -e 's/^ROBINHOOD_UNATTENDED_CONFIRMED = "true"$/ROBINHOOD_UNATTENDED_CONFIRMED = "false"/' \
       -e 's/^WATCH_QUOTE_PILOT_ENABLED = "true"$/WATCH_QUOTE_PILOT_ENABLED = "false"/') \
       <(git show "$after:wrangler.toml"); then
    echo false; exit 0
  fi
fi
echo true
