#!/usr/bin/env bash
# Deploys the lending demo next to a Curb stack and adds it to
# deployments/<name>.json:
#
#   1. the thin pair (DEMO): fund shares and USDC, seeded with 10 shares and
#      10 x NAV in USDC, 0.30% fee. The keeper administers it and puts it back
#      to NAV after anyone moves it (scripts/keeper.sh);
#   2. two lending markets (DEMO) from the same Wasm with the same parameters
#      (90% collateral factor, 1% liquidation bonus, 8% a year): one priced by
#      the pair, one priced by Curb;
#   3. the desk approves all three to hold the fund token;
#   4. USDC for each market to lend, from the issuer account's float.
#
# Usage:  scripts/deploy-markets.sh [testnet|testnet-rapid]
# Environment: NETWORK, ADMIN (curb-admin), KEEPER (curb-keeper),
#   FUNDER (curb-issuer), CURB_SUPPLY and DEX_SUPPLY (USDC, default 1500 and 1000)
set -euo pipefail
DEPLOYMENT="${1:-testnet}"
NETWORK="${NETWORK:-testnet}"
ADMIN="${ADMIN:-curb-admin}"
KEEPER="${KEEPER:-curb-keeper}"
FUNDER="${FUNDER:-curb-issuer}"
CURB_SUPPLY="${CURB_SUPPLY:-1500}"
DEX_SUPPLY="${DEX_SUPPLY:-1000}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WASM="$ROOT/target/wasm32v1-none/release"
DEP="$ROOT/deployments/$DEPLOYMENT.json"
net=(--network "$NETWORK")
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
get() { python3 -c "import json; d = json.load(open('$DEP')); print($1)"; }
invoke() { stellar contract invoke "${net[@]}" --id "$1" --source "$2" -- "${@:3}"; }
view() { stellar contract invoke "${net[@]}" --id "$1" --source "$ADMIN" --send=no -- "${@:2}"; }
retry() { for i in 1 2 3; do "$@" && return 0; sleep 5; done; return 1; }

FUND="$(get "d['fund']['contract']")"
FUND_LINE="$(get "d['fund']['code'] + ':' + d['fund']['issuer']")"
USDC="$(get "d['usdc']['contract']")"
USDC_LINE="$(get "'USDC:' + d['usdc']['issuer']")"
FEED="$(get "d['feed']")"
DESK="$(get "d['desk']")"
POOL="$(get "d['pool']")"
ADMIN_ADDR="$(stellar keys address "$ADMIN")"
KEEPER_ADDR="$(stellar keys address "$KEEPER")"
FUNDER_ADDR="$(stellar keys address "$FUNDER")"
START_LEDGER="$(curl -s https://horizon-testnet.stellar.org/ | python3 -c 'import json,sys; print(json.load(sys.stdin)["history_latest_ledger"])')"
PARAMS='{"collateral_factor_bps":9000,"liquidation_bonus_bps":100,"rate_bps":800}'

step "Building contracts"
(cd "$ROOT" && stellar contract build --quiet)

step "Keeper: trustlines, demo shares and a little USDC to keep the pair at NAV"
for line in "$USDC_LINE" "$FUND_LINE"; do
  stellar tx new change-trust "${net[@]}" --source-account "$KEEPER" --line "$line" >/dev/null 2>&1 || true
done
retry invoke "$DESK" "$KEEPER" faucet --holder "$KEEPER_ADDR" >/dev/null || echo "  (faucet on cooldown: keeper already holds shares)"
held="$(view "$USDC" balance --id "$KEEPER_ADDR" | tr -d '"')"
if [ "$held" -lt 1000000000 ]; then
  retry invoke "$USDC" "$FUNDER" transfer --from "$FUNDER_ADDR" --to "$KEEPER_ADDR" --amount 2000000000 >/dev/null
fi
echo "  keeper $KEEPER_ADDR"

step "Thin pair (DEMO)"
# PAIR=<id> resumes with a pair already deployed.
PAIR="${PAIR:-$(stellar contract deploy "${net[@]}" --wasm "$WASM/curb_demo_pair.wasm" --source "$ADMIN" -- \
  --admin "$KEEPER_ADDR" --fund "$FUND" --usdc "$USDC" --fee_bps 30)}"
retry invoke "$DESK" "$ADMIN" approve --holder "$PAIR" >/dev/null
NAV="$(view "$FEED" lastprice --asset "{\"Stellar\":\"$FUND\"}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["price"])')"
SEED_USDC="$(python3 -c "print(100000000 * $NAV // 10**14)")"  # 10 shares at NAV
retry invoke "$PAIR" "$KEEPER" reset --fund_target 100000000 --usdc_target "$SEED_USDC" >/dev/null
echo "  pair $PAIR: 10 shares, $(python3 -c "print($SEED_USDC/1e7)") USDC"

step "Lending markets (DEMO): same code, same parameters, two price sources"
DEX="$(stellar contract deploy "${net[@]}" --wasm "$WASM/curb_demo_market.wasm" --source "$ADMIN" -- \
  --admin "$ADMIN_ADDR" --usdc "$USDC" --fund "$FUND" --pricing "{\"Dex\":\"$PAIR\"}" --params "$PARAMS")"
CURB="$(stellar contract deploy "${net[@]}" --wasm "$WASM/curb_demo_market.wasm" --source "$ADMIN" -- \
  --admin "$ADMIN_ADDR" --usdc "$USDC" --fund "$FUND" --pricing "{\"Curb\":\"$POOL\"}" --params "$PARAMS")"
for m in "$DEX" "$CURB"; do retry invoke "$DESK" "$ADMIN" approve --holder "$m" >/dev/null; done
retry invoke "$DEX" "$FUNDER" supply --from "$FUNDER_ADDR" --amount "$(( DEX_SUPPLY * 10000000 ))" >/dev/null
retry invoke "$CURB" "$FUNDER" supply --from "$FUNDER_ADDR" --amount "$(( CURB_SUPPLY * 10000000 ))" >/dev/null
echo "  priced by the pair  $DEX  ($DEX_SUPPLY USDC to lend)"
echo "  priced by Curb      $CURB  ($CURB_SUPPLY USDC to lend)"

python3 - "$DEP" "$PAIR" "$DEX" "$CURB" "$KEEPER_ADDR" "$START_LEDGER" <<'PY'
import json, sys
path, pair, dex, curb, keeper, start = sys.argv[1:]
d = json.load(open(path))
d["lending"] = {
    "pair": pair,
    "dex": dex,
    "curb": curb,
    "pairAdmin": keeper,
    "startLedger": int(start),
}
open(path, "w").write(json.dumps(d, indent=2, ensure_ascii=False) + "\n")
PY
step "Done: $DEP"
