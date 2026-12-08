#!/bin/sh
# Runs register-idempotency.test.js against main's register.js ("before") and this branch ("after").
# Usage (from event/): sh netlify/tests/run-before-after.sh [base-ref, default origin/main]
set -u
BASE=${1:-origin/main}
TMP=$(mktemp -d)
mkdir -p "$TMP/netlify/functions"
git show "$BASE:event/netlify/functions/register.js" > "$TMP/netlify/functions/register.js" || exit 1
run() { REGISTER_IMPL="$1" node --test --test-reporter=tap netlify/tests/register-idempotency.test.js 2>/dev/null | grep -E '^(not )?ok [0-9]+ - ' | sed -E 's/^ok [0-9]+ - /PASS  /; s/^not ok [0-9]+ - /FAIL  /'; }
echo "== BEFORE ($BASE: $(git rev-parse --short "$BASE"), register.js $(git rev-parse --short "$BASE:event/netlify/functions/register.js"))"
run "$TMP/netlify/functions/register.js"
echo
echo "== AFTER (working tree)"
run "$PWD/netlify/functions/register.js"
rm -rf "$TMP"
