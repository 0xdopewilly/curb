#!/usr/bin/env bash
# Keeps a demo deployment running, doing what a fund administrator and any
# passer-by would do:
#
#   - publishes the day's NAV when the last print is older than NAV_EVERY
#     (default 20 hours; the pool halts exits at 26);
#   - cranks the pool when there is work: shares held while the desk is open,
#     or a ticket that has settled;
#   - lending demo (scripts/deploy-markets.sh): puts the thin pair back to NAV
#     when someone has moved it more than 0.5%, and liquidates every loan past
#     its limit in both markets, as any liquidation bot would.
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

# The lending demo: the pair back to NAV, then any loan past its limit.
lending() {
  local PAIR DEX CURB START nav spot off latest from market borrower loan out
  read -r PAIR DEX CURB START <<<"$(python3 -c "
import json; l = json.load(open('$1')).get('lending')
print(l['pair'], l['dex'], l['curb'], l['startLedger']) if l else print()" 2>/dev/null || true)"
  [ -n "$PAIR" ] || return 0
  nav="$(view "$FEED" lastprice --asset "{\"Stellar\":\"$FUND\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["price"])' 2>/dev/null || true)"
  spot="$(view "$PAIR" spot | tr -d '"' || true)"
  if [ -z "$nav" ] || [ -z "$spot" ]; then log "lending: RPC read failed"; return 0; fi
  off="$(python3 -c "print(abs($spot - $nav) * 10000 // $nav)")"
  if [ "$off" -gt 50 ]; then
    log "pair is $off bps off NAV: putting it back"
    if stellar contract invoke --id "$PAIR" --source "$KEEPER" --network "$NETWORK" -- reset \
        --fund_target 100000000 --usdc_target "$(python3 -c "print(100000000 * $nav // 10**14)")" >/dev/null 2>&1; then
      log "  pair back at NAV"
    else
      log "  pair reset failed"
    fi
  fi

  # Borrowers from the markets' events (the RPC keeps about 7 days), then
  # only those whose last word was not a liquidation.
  latest="$(curl -s -X POST "${RPC_URL:-https://soroban-testnet.stellar.org}" -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])' 2>/dev/null || echo 0)"
  from=$(( latest - 115000 > START ? latest - 115000 : START ))
  for market in "$DEX" "$CURB"; do
    for borrower in $(stellar events --network "$NETWORK" --start-ledger "$from" --id "$market" --output json --count 2000 2>/dev/null | python3 -c '
import json, sys
state = {}
for line in sys.stdin:
    try:
        e = json.loads(line)
    except ValueError:
        continue
    who, kind = e.get("params", {}).get("borrower"), e.get("event_name")
    if kind == "Borrowed":
        state[who] = True
    elif kind == "Liquidated":
        state[who] = False
print(" ".join(w for w, live in state.items() if live))'); do
      loan="$(view "$market" loan --borrower "$borrower" || true)"
      if printf '%s' "$loan" | python3 -c 'import json,sys; sys.exit(0 if json.load(sys.stdin)["liquidatable"] else 1)' 2>/dev/null; then
        if out="$(stellar contract invoke --id "$market" --source "$KEEPER" --network "$NETWORK" -- liquidate \
            --liquidator "$KEEPER_ADDR" --borrower "$borrower" 2>/dev/null | tail -1)"; then
          log "liquidated ${borrower:0:8} in the $([ "$market" = "$CURB" ] && echo Curb || echo pair)-priced market: $out"
        else
          log "liquidation of ${borrower:0:8} failed"
        fi
      fi
    done
  done
}

KEEPER_ADDR="$(stellar keys address "$KEEPER")"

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

  lending "$dep"
done
