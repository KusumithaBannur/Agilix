#!/usr/bin/env bash
# Checks a running Docker Compose stack end to end, through nginx like a browser would.
# Start the stack first:  docker compose up --build --detach --wait
# Then run:               bash scripts/smoke-test.sh
set -euo pipefail

BASE="${BASE_URL:-http://localhost:8080}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
step() { echo "- $1"; }

step "The frontend page loads"
curl -fsS "$BASE/" | grep -q '<div id="root">'

step "The backend and its database are healthy"
curl -fsS "$BASE/api/health" | grep -q '"database":"ok"'

step "Register a throwaway account; its session cookie works"
EMAIL="smoke-$(date +%s)-$RANDOM@example.test"
PASSWORD="smoke-$RANDOM-$RANDOM-$RANDOM"
curl -fsS -c "$WORK/cookies" -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/register" > /dev/null
curl -fsS -b "$WORK/cookies" "$BASE/api/auth/me" | grep -q "$EMAIL"

step "Create a team (the app's database user can write)"
TEAM_ID=$(curl -fsS -b "$WORK/cookies" -H "Content-Type: application/json" \
  -d '{"name":"Smoke test team","hoursPerPoint":2}' "$BASE/api/teams" | sed -E 's/.*"id":([0-9]+).*/\1/')

step "The backend reaches the optimizer, and the request id follows the request"
STATUS=$(curl -sS -o "$WORK/body" -D "$WORK/headers" -w "%{http_code}" -b "$WORK/cookies" \
  -H "Content-Type: application/json" -d '{"title":"Smoke test task"}' \
  "$BASE/api/teams/$TEAM_ID/tasks/estimate")
# 200 with a trained model; 503 "not been trained" without one. Both mean the optimizer answered.
if [ "$STATUS" != 200 ] && ! grep -q "not been trained" "$WORK/body"; then
  echo "Unexpected answer $STATUS: $(cat "$WORK/body")"; exit 1
fi
REQUEST_ID=$(grep -i "^x-request-id:" "$WORK/headers" | tr -d '\r' | awk '{print $2}')
for _ in 1 2 3 4 5; do
  if docker compose logs optimizer | grep -q "\"requestId\":\"$REQUEST_ID\""; then
    echo "All checks passed (request id $REQUEST_ID found in the optimizer's log)"
    exit 0
  fi
  sleep 1
done
echo "The optimizer's log has no line with request id $REQUEST_ID"; exit 1
