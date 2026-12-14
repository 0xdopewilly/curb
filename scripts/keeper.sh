#!/usr/bin/env bash
# Keeps a demo deployment running, doing what a fund administrator and any
# passer-by would do:
#
#   - publishes the day's NAV when the last print is older than NAV_EVERY
#     (default 20 hours; the pool halts exits at 26);
#   - cranks the pool when there is work: shares held while the desk is open,
#     or a ticket that has settled.
#
# The crank is permissionless. The NAV print is the only privileged call, and
# the feed takes it only from its publisher (curb-keeper, not the admin), only
# within 10% of the last print, and the pool still halts exits on any move over
# 0.50% until the admin acknowledges it.
#
# Usage:  scripts/keeper.sh [deployment ...]   (default: every deployments/*.json)
# Environment: KEEPER (identity, default curb-keeper), NETWORK, NAV_EVERY (seconds)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEEPER="${KEEPER:-curb-keeper}"
NETWORK="${NETWORK:-testnet}"
NAV_EVERY="${NAV_EVERY:-72000}"

names=("$@")
if [ ${#names[@]} -eq 0 ]; then
  for f in "$ROOT"/deployments/*.json; do names+=("$(basename "$f" .json)"); done
fi

log() { printf '%s  %-14s %s\n' "$(date -u +%FT%TZ)" "$name" "$*"; }
view() { stellar contract invoke --id "$1" --source "$KEEPER" --network "$NETWORK" --send=no -- "${@:2}" 2>/dev/null; }

for name in "${names[@]}"; do
  dep="$ROOT/deployments/$name.json"
  read -r FEED POOL DESK FUND NET <<<"$(python3 -c "
import json; d = json.load(open('$dep'))
print(d['feed'], d['pool'], d['desk'], d['fund']['contract'], d['network'])")"
  [ "$NET" = "$NETWORK" ] || continue
  now="$(date -u +%s)"

  last="$(view "$FEED" lastprice --asset "{\"Stellar\":\"$FUND\"}" || true)"
  if [ -z "$last" ]; then log "RPC read failed; will try again next run"; continue; fi
  age="$(python3 -c "
import json, sys
s = '''$last'''.strip()
print($now - json.loads(s)['timestamp'] if s and s != 'null' else 10**9)")"
  if [ "$age" -gt "$NAV_EVERY" ]; then
    log "NAV is ${age}s old: publishing"
    DEPLOYMENT="$name" PUBLISHER="$KEEPER" NETWORK="$NETWORK" "$ROOT/scripts/publish-nav.sh" | sed "s/^ */$(date -u +%FT%TZ)  $(printf '%-14s' "$name") /"
  fi

  state="$(view "$POOL" state || true)"
  tickets="$(view "$POOL" tickets || true)"
  is_open="$(view "$DESK" is_open --at "$now" || true)"
  if [ -z "$state" ] || [ -z "$tickets" ] || [ -z "$is_open" ]; then
    log "RPC read failed; will try again next run"
    continue
  fi
  work="$(python3 -c "
import json
state = json.loads('''$state''')
tickets = json.loads('''$tickets''')
is_open = '''$is_open'''.strip() == 'true'
due = [t['id'] for t in tickets if not t['claimed'] and t['settles_at'] <= $now]
held = int(state['held_shares'])
reasons = []
if held > 0 and is_open: reasons.append(f'hand {held / 1e7:,.2f} shares to the desk')
if due: reasons.append('collect ticket ' + ', '.join(f'#{i}' for i in due))
print('; '.join(reasons))")"
  if [ -n "$work" ]; then
    log "crank: $work"
    if report="$(stellar contract invoke --id "$POOL" --source "$KEEPER" --network "$NETWORK" -- crank 2>&1 | tail -1)"; then
      log "  $report"
    else
      log "  crank failed: $report"
    fi
  else
    # A heartbeat, so the log shows the keeper is alive on quiet runs too.
    log "ok: NAV $((age / 3600))h$(((age % 3600) / 60))m old, nothing to crank"
  fi
done
