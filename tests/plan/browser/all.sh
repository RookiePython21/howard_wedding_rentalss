#!/usr/bin/env bash
# Every browser check, against local shops with made-up vendors and the Stripe sandbox.
# bash tests/plan/browser/all.sh <env file with STRIPE_TEST_SECRET_KEY> <built site> <private files> <work folder>
set -u
KEY=$(sed -nE 's/^STRIPE_TEST_SECRET_KEY="?([^"]*)"?.*/\1/p' "$1" | tr -d '\r'); DIST=$2; FILES=$3; W=$4; mkdir -p "$W/shots"
export STRIPE_API_KEY=$KEY STRIPE_TEST_SECRET_KEY=$KEY; PLAN_STRIPE_WEBHOOK_SECRET=$(stripe listen --print-secret); export PLAN_STRIPE_WEBHOOK_SECRET
shop() { node --no-warnings --import tsx scripts/plan-dev.ts --budget demo --port "$1" --old "$2" --files "$FILES" --dist "$DIST" --mail "$W/mail$1" > "$W/shop$1.log" 2>&1 & }
shop 4421 on; A=$!; shop 4422 off; B=$!
stripe listen --forward-to localhost:4421/api/plan/webhook > "$W/listen.log" 2>&1 & C=$!
for i in $(seq 60); do grep -q "ready on" "$W/shop4421.log" "$W/shop4422.log" && grep -q "Ready" "$W/listen.log" && break; sleep 1; done; sleep 3
# Two at a time: more than that and Chrome starts timing out.
( LANES="${LANES:-ABCDEFGH}" COOKIE_FILE="$W/cookie" node tests/plan/browser/purchase.mjs http://localhost:4421 "$FILES" "$W/shots" > "$W/purchase.log" 2>&1; node tests/plan/browser/planner.mjs http://localhost:4421 "$W/cookie" "$W/shots" > "$W/planner.log" 2>&1 ) & P=$!
[ -n "${QUICK:-}" ] || ( for x in launch offer site; do node tests/plan/browser/$x.mjs http://localhost:4422 "$W/shots" > "$W/$x.log" 2>&1; done; node tests/plan/browser/email-link.mjs http://localhost:4422 "$W/mail4422" > "$W/email-link.log" 2>&1; for x in behavior layout; do node tests/plan/browser/$x.mjs http://localhost:4421 > "$W/$x.log" 2>&1; done ) & Q=$!
wait $P $Q
for x in purchase planner launch offer email-link behavior layout site; do echo "-- $x"; grep -E "FAIL|rror" "$W/$x.log" | cut -c1-260; tail -1 "$W/$x.log" | cut -c1-200; done
kill $A $B $C
