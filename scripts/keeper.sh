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
#   - Blend pool (scripts/blend-deploy.sh): starts Blend's liquidation auction
#     for any loan under its limit, fills it just before block 200 so the debt
#     is repaid in full, and sells the shares it takes to Curb at NAV. Any Blend
#     liquidator can do this; it needs no rights.
#
# The crank is permissionless. The NAV print is the only privileged call, and
# the feed takes it only from its publisher (curb-keeper, not the admin), only
# within 10% of the last print, and the pool still halts exits on any move over
# 0.50% until the admin acknowledges it.
#
# Usage:  scripts/keeper.sh [deployment ...]   (default: every deployments/*.json)
# Environment: KEEPER (identity, default curb-keeper), NETWORK, NAV_EVERY (seconds),
#              FILL_AT and MAX_WAIT (the Blend fill, below)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEEPER="${KEEPER:-curb-keeper}"
NETWORK="${NETWORK:-testnet}"
NAV_EVERY="${NAV_EVERY:-72000}"
GRACE="${GRACE:-180}"          # ledgers, about 15 minutes
LOOKBACK="${LOOKBACK:-52000}"  # ledgers, about 3 days of market events
FILL_AT="${FILL_AT:-194}"      # Blend auction block to send the fill at (of 200); it lands 2 or 3 later
BLEND_GRACE="${BLEND_GRACE:-360}" # ledgers, about 30 minutes: a new Blend loan is left to the run that opened it
MAX_WAIT="${MAX_WAIT:-330}"    # seconds a run will wait for it: more than the 5-minute tick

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
    for borrower in $(for ((start = from; start <= latest; start += 10000)); do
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

# The Blend pool (deployments/*.json "blend"): Blend's own lending pool,
# lending USDC against the fund and priced by the NAV feed. The keeper is its
# liquidator. When a loan slips under its limit it starts Blend's liquidation
# auction; then it fills the auction and sells the shares it took to Curb.
#
# Blend's auction grows the lot (the collateral the filler takes) 0.5% a block
# for 200 blocks, then shrinks the bid (the debt the filler repays) 0.5% a
# block. Whatever the bid has shrunk by when someone fills stays on the
# borrower's loan with the collateral behind it gone. With a buyer at NAV, the lot is worth the debt plus Blend's bonus
# well before block 200, so the keeper fills at FILL_AT and the pool gets every
# USDC back. Its only buyer otherwise is the thin pair, which pays a fraction
# of NAV, so nobody fills until the bid has shrunk to what the pair would pay.
ledger() {
  curl -s -X POST "${RPC_URL:-https://soroban-testnet.stellar.org}" -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])' 2>/dev/null || echo 0
}

blend() {
  local POOL USDC FUND CURB START latest from user pos auction block age wait pct d_rate repay before after seized quote out
  read -r POOL USDC FUND CURB START <<<"$(python3 -c "
import json; d = json.load(open('$1')); b = d.get('blend')
print(b['pool'], d['usdc']['contract'], d['fund']['contract'], d['pool'], b['startLedger']) if b else print()" 2>/dev/null || true)"
  [ -n "$POOL" ] || return 0
  latest="$(curl -s -X POST "${RPC_URL:-https://soroban-testnet.stellar.org}" -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])' 2>/dev/null || echo 0)"
  if [ "${latest:-0}" -le 0 ]; then log "blend: RPC read failed"; return 0; fi
  from=$(( latest - LOOKBACK > START ? latest - LOOKBACK : START ))

  for user in $(for ((start = from; start <= latest; start += 10000)); do
      stellar events --network "$NETWORK" --start-ledger "$start" --id "$POOL" --output json --count 2000 2>/dev/null || true
    done | python3 "$ROOT/scripts/blend.py" borrowers "$(( latest - BLEND_GRACE ))"); do
    [ "$user" = "$KEEPER_ADDR" ] && continue
    pos="$(view "$POOL" get_positions --address "$user" || true)"
    printf '%s' "$pos" | python3 -c 'import json,sys; sys.exit(0 if json.load(sys.stdin)["liabilities"] else 1)' 2>/dev/null || continue

    auction="$(view "$POOL" get_auction --auction_type 0 --user "$user" || true)"
    if [ -z "$auction" ]; then
      # No auction yet: Blend itself says whether the loan is under its limit.
      # It also wants the loan back between 1.03 and 1.15 health afterwards,
      # so try the share of it that usually lands there first.
      for pct in 60 50 70 40 80 30; do
        if view "$POOL" new_auction --auction_type 0 --user "$user" --bid "[\"$USDC\"]" --lot "[\"$FUND\"]" --percent "$pct" >/dev/null; then
          if stellar contract invoke --id "$POOL" --source "$KEEPER" --network "$NETWORK" -- new_auction --auction_type 0 \
              --user "$user" --bid "[\"$USDC\"]" --lot "[\"$FUND\"]" --percent "$pct" >/dev/null 2>&1; then
            log "blend: ${user:0:8}'s loan is under its limit: auction for ${pct}% of it started"
          else
            log "blend: starting ${user:0:8}'s auction failed"
          fi
          break
        fi
      done
      continue
    fi

    block="$(printf '%s' "$auction" | python3 -c 'import json,sys; print(json.load(sys.stdin)["block"])')"
    age=$(( $(ledger) - block ))
    wait=$(( (FILL_AT - age) * 5 ))
    if [ "$wait" -gt "$MAX_WAIT" ]; then
      log "blend: ${user:0:8}'s auction is at block $age of 200: filling at $FILL_AT"
      continue
    fi
    if [ "$wait" -gt 0 ]; then
      sleep "$wait"
      # The hourly proof's own liquidator fills a block earlier.
      if ! view "$POOL" get_auction --auction_type 0 --user "$user" >/dev/null; then
        log "blend: ${user:0:8}'s auction was filled by someone else"
        continue
      fi
    fi

    # Fill it, repay the debt it hands over and take the collateral out, in one
    # call; then sell what came out to Curb.
    d_rate="$(view "$POOL" get_reserve --asset "$USDC" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["d_rate"])' 2>/dev/null || true)"
    repay="$(printf '%s' "$auction" | python3 -c "
import json, sys; sys.path.insert(0, '$ROOT/scripts'); import blend
print(blend.repay(int(json.load(sys.stdin)['bid']['$USDC']), int('${d_rate:-0}')))" 2>/dev/null || true)"
    [ -n "$repay" ] && [ -n "$d_rate" ] || { log "blend: RPC read failed"; continue; }
    before="$(view "$FUND" balance --id "$KEEPER_ADDR" | tr -d '"' || echo 0)"
    if ! stellar contract invoke --id "$POOL" --source "$KEEPER" --network "$NETWORK" -- submit \
        --from "$KEEPER_ADDR" --spender "$KEEPER_ADDR" --to "$KEEPER_ADDR" --requests "[
          {\"address\":\"$user\",\"amount\":\"100\",\"request_type\":6},
          {\"address\":\"$USDC\",\"amount\":\"$repay\",\"request_type\":5},
          {\"address\":\"$FUND\",\"amount\":\"100000000000000000\",\"request_type\":3}]" >/dev/null 2>&1; then
      log "blend: filling ${user:0:8}'s auction failed (someone else may have filled it)"
      continue
    fi
    after="$(view "$FUND" balance --id "$KEEPER_ADDR" | tr -d '"' || echo 0)"
    seized=$(( after - before ))
    log "blend: filled ${user:0:8}'s auction at block $(( $(ledger) - block )) of 200: debt repaid in full, $(python3 -c "print(f'{$seized / 1e7:,.2f}')") shares taken"
    [ "$seized" -gt 0 ] || continue
    out="$(view "$CURB" quote --shares "$seized" | python3 -c 'import json,sys; print(json.load(sys.stdin)["out"])' 2>/dev/null || true)"
    if [ -n "$out" ] && quote="$(stellar contract invoke --id "$CURB" --source "$KEEPER" --network "$NETWORK" -- exit \
        --holder "$KEEPER_ADDR" --shares "$seized" --min_out "$(( out * 99 / 100 ))" 2>/dev/null | tail -1 | tr -d '"')"; then
      log "  sold them to Curb at NAV for $(python3 -c "print(f'{$quote / 1e7:,.2f}')") USDC"
    else
      log "  Curb would not buy them now: holding $(python3 -c "print(f'{$seized / 1e7:,.2f}')") shares"
    fi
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
  blend "$dep"
done
