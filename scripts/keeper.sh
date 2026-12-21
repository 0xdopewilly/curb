#!/usr/bin/env bash
# Keeps a demo deployment running, doing what a fund administrator and any
# passer-by would do:
#
#   - publishes the day's NAV when the last print is older than NAV_EVERY
#     (default 20 hours; the pool halts exits at 26);
#   - cranks the pool when there is work: shares held while the desk is open,
#     or a ticket that has settled;
#   - lending demo (scripts/deploy-markets.sh): liquidates every loan past its
#     limit in both markets, as any liquidation bot would, and covers the bad
#     debt that leaves in the pair-priced market; then puts the thin pair back
#     to NAV when someone has moved it more than 0.5%. Loans and trades younger
#     than 15 minutes are left to the visitor or proof run that made them.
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
GRACE="${GRACE:-180}"          # ledgers, about 15 minutes
LOOKBACK="${LOOKBACK:-52000}"  # ledgers, about 3 days of market events

names=("$@")
if [ ${#names[@]} -eq 0 ]; then
  for f in "$ROOT"/deployments/*.json; do names+=("$(basename "$f" .json)"); done
fi

log() { printf '%s  %-14s %s\n' "$(date -u +%FT%TZ)" "$name" "$*"; }
view() { stellar contract invoke --id "$1" --source "$KEEPER" --network "$NETWORK" --send=no -- "${@:2}" 2>/dev/null; }

# The lending demo: close any loan past its limit, then put the pair back at NAV.
lending() {
  local PAIR DEX CURB START USDC nav spot off latest from market borrower loan out bad cash name_of start
  read -r PAIR DEX CURB START USDC <<<"$(python3 -c "
import json; d = json.load(open('$1')); l = d.get('lending')
print(l['pair'], l['dex'], l['curb'], l['startLedger'], d['usdc']['contract']) if l else print()" 2>/dev/null || true)"
  [ -n "$PAIR" ] || return 0

  # Liquidate first: borrowers from the markets' events over the last LOOKBACK
  # ledgers, then only those whose last word was not a liquidation. A visitor
  # who leaves mid-run leaves a loan behind; this closes it. The RPC searches
  # at most 10,000 ledgers per query, so read the week in windows. Loans and
  # pair moves younger than GRACE ledgers (15 minutes) are left alone: the
  # visitor or the hourly proof that made them is still liquidating them.
  latest="$(curl -s -X POST "${RPC_URL:-https://soroban-testnet.stellar.org}" -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])' 2>/dev/null || echo 0)"
  if [ "${latest:-0}" -le 0 ]; then log "lending: RPC read failed"; return 0; fi
  from=$(( latest - LOOKBACK > START ? latest - LOOKBACK : START ))
  cash="$(view "$USDC" balance --id "$KEEPER_ADDR" | tr -d '"' || echo 0)"
  for market in "$DEX" "$CURB"; do
    name_of="$([ "$market" = "$CURB" ] && echo Curb || echo pair)-priced market"
    for borrower in $(for start in $(seq "$from" 10000 "$latest"); do
        stellar events --network "$NETWORK" --start-ledger "$start" --id "$market" --output json --count 2000 2>/dev/null || true
      done | python3 -c '
import json, sys
latest, grace = int(sys.argv[1]), int(sys.argv[2])
events = {}
for line in sys.stdin:
    try:
        e = json.loads(line)
    except ValueError:
        continue
    events[e.get("id", "")] = e
state = {}
for _, e in sorted(events.items()):
    who, kind = e.get("params", {}).get("borrower"), e.get("event_name")
    if kind == "Borrowed":
        state[who] = int(e.get("ledger", latest))
    elif kind == "Liquidated":
        state[who] = None
print(" ".join(w for w, at in state.items() if at is not None and at <= latest - grace))' "$latest" "$GRACE"); do
      loan="$(view "$market" loan --borrower "$borrower" || true)"
      if printf '%s' "$loan" | python3 -c 'import json,sys; sys.exit(0 if json.load(sys.stdin)["liquidatable"] else 1)' 2>/dev/null; then
        if out="$(stellar contract invoke --id "$market" --source "$KEEPER" --network "$NETWORK" -- liquidate \
            --liquidator "$KEEPER_ADDR" --borrower "$borrower" 2>/dev/null | tail -1)"; then
          log "liquidated ${borrower:0:8} in the $name_of: $out"
        else
          log "liquidation of ${borrower:0:8} failed"
        fi
      fi
    done

    # Cover whatever bad debt is on the books, from these liquidations or from
    # a run that stopped between liquidating and covering, so the market can
    # keep lending to the next visitor. Keep 100 USDC for pair resets.
    bad="$(view "$market" state | python3 -c 'import json,sys; print(int(json.load(sys.stdin)["bad_debt"]))' 2>/dev/null || echo 0)"
    cash="$(view "$USDC" balance --id "$KEEPER_ADDR" | tr -d '"' || echo 0)"
    if [ "${bad:-0}" -gt 0 ] && [ "$(python3 -c "print(int(${cash:-0}) - $bad >= 1000000000)")" = True ]; then
      if stellar contract invoke --id "$market" --source "$KEEPER" --network "$NETWORK" -- cover \
          --from "$KEEPER_ADDR" --amount "$bad" >/dev/null 2>&1; then
        log "covered $(python3 -c "print(f'{$bad / 1e7:.2f}')") USDC of bad debt in the $name_of"
      else
        log "cover failed in the $name_of"
      fi
    elif [ "${bad:-0}" -gt 0 ]; then
      log "$(python3 -c "print(f'{$bad / 1e7:.2f}')") USDC of bad debt left in the $name_of: keeper USDC too low to cover"
    fi
  done

  # Then put the pair back at NAV, after any liquidation that sold into it.
  nav="$(view "$FEED" lastprice --asset "{\"Stellar\":\"$FUND\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["price"])' 2>/dev/null || true)"
  spot="$(view "$PAIR" spot | tr -d '"' || true)"
  if [ -z "$nav" ] || [ -z "$spot" ]; then log "lending: RPC read failed"; return 0; fi
  off="$(python3 -c "print(abs($spot - $nav) * 10000 // $nav)")"
  moved="$(stellar events --network "$NETWORK" --start-ledger "$(( latest - GRACE ))" --id "$PAIR" --output json --count 200 2>/dev/null \
    | python3 -c 'import json,sys
print(sum(1 for l in sys.stdin if l.strip().startswith("{") and json.loads(l).get("event_name") == "Swapped"))' 2>/dev/null || echo 0)"
  if [ "$off" -gt 50 ] && [ "${moved:-0}" -gt 0 ]; then
    log "pair is $off bps off NAV after a trade in the last 15 minutes: leaving it for now"
  elif [ "$off" -gt 50 ]; then
    log "pair is $off bps off NAV: putting it back"
    if stellar contract invoke --id "$PAIR" --source "$KEEPER" --network "$NETWORK" -- reset \
        --fund_target 100000000 --usdc_target "$(python3 -c "print(100000000 * $nav // 10**14)")" >/dev/null 2>&1; then
      log "  pair back at NAV"
    else
      log "  pair reset failed"
    fi
  fi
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
