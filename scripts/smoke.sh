#!/usr/bin/env bash
# HeadMCP production smoke test.
# Usage: BASE=https://host ADMIN_TOKEN=... MCP_TOKEN=... DEVICE_TOKEN=... bash scripts/smoke.sh
set -uo pipefail

BASE="${BASE:-http://localhost:3000}"
ADMIN_TOKEN="${ADMIN_TOKEN:?ADMIN_TOKEN required}"
MCP_TOKEN="${MCP_TOKEN:-$ADMIN_TOKEN}"
DEVICE_TOKEN="${DEVICE_TOKEN:-$MCP_TOKEN}"

pass=0
fail=0

check() {
  local name="$1" expected="$2" actual="$3" extra="${4:-}"
  if [[ "$actual" == "$expected" ]]; then
    printf 'PASS  %-28s %s %s\n' "$name" "$actual" "$extra"
    pass=$((pass + 1))
  else
    printf 'FAIL  %-28s got %s want %s %s\n' "$name" "$actual" "$expected" "$extra"
    fail=$((fail + 1))
  fi
}

code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# --- public ---
check "health" 200 "$(code "$BASE/api/health")"
check "page" 200 "$(code "$BASE/")"

health=$(curl -s "$BASE/api/health")
echo "$health" | grep -q '"driver":"d1"' && { echo "PASS  health driver= d1"; pass=$((pass+1)); } || { echo "FAIL  health driver not d1"; fail=$((fail+1)); }

# --- auth boundaries ---
check "mutation no auth" 401 "$(code -X POST "$BASE/api/servers" -H 'content-type: application/json' -d '{"name":"smoke","baseUrl":"https://example.com/mcp"}')"
check "mcp no auth" 401 "$(code -X POST "$BASE/api/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}')"
check "logs no auth" 401 "$(code "$BASE/api/logs")"

# --- MCP handshake ---
init=$(curl -s -X POST "$BASE/api/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H "authorization: Bearer $MCP_TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}')
echo "$init" | grep -q 'headmcp-gateway' && { echo "PASS  mcp initialize"; pass=$((pass+1)); } || { echo "FAIL  mcp initialize: $init"; fail=$((fail+1)); }

tools=$(curl -s -X POST "$BASE/api/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H "authorization: Bearer $MCP_TOKEN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}')
count=$(printf '%s' "$tools" | grep -o '"name":' | wc -l | tr -d ' ')
[[ "${count:-0}" -ge 4 ]] && { echo "PASS  tools listed ($count)"; pass=$((pass+1)); } || { echo "FAIL  tools listed ($count)"; fail=$((fail+1)); }

# --- upstream call (needs a registered server) ---
first_tool=$(curl -s "$BASE/api/tools" | grep -o '"namespacedName":"[^"]*"' | head -1 | cut -d'"' -f4)
if [[ -n "${first_tool:-}" ]]; then
  call=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/tools/call" -H 'content-type: application/json' -H "authorization: Bearer $ADMIN_TOKEN" -d "{\"namespacedName\":\"$first_tool\"}")
  check "tool call $first_tool" 200 "$call"
else
  echo "SKIP  tool call (no cached tools)"
fi

# --- device ingest + SSE ---
server_slug=$(curl -s "$BASE/api/servers" | grep -o '"slug":"[^"]*"' | head -1 | cut -d'"' -f4)
if [[ -n "${server_slug:-}" ]]; then
  check "device ingest" 202 "$(code -X POST "$BASE/api/events/ingest" -H 'content-type: application/json' -H "x-device-token: $DEVICE_TOKEN" -d "{\"serverSlug\":\"$server_slug\",\"kind\":\"smoke\",\"payload\":{\"t\":1}}")"

  tmp=$(mktemp)
  (timeout 8 curl -sN "$BASE/api/events" -H "authorization: Bearer $ADMIN_TOKEN" > "$tmp") &
  sleep 2
  curl -s -o /dev/null -X POST "$BASE/api/tools/call" -H 'content-type: application/json' -H "authorization: Bearer $ADMIN_TOKEN" -d "{\"namespacedName\":\"$first_tool\"}"
  sleep 4
  if grep -q 'event: audit' "$tmp"; then echo "PASS  sse stream"; pass=$((pass+1)); else echo "FAIL  sse stream"; fail=$((fail+1)); fi
  rm -f "$tmp"
fi

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[[ $fail -eq 0 ]]
