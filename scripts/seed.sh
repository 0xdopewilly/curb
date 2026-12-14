#!/usr/bin/env bash
# Puts real activity on a fresh deployment:
#   - buys testnet USDC on the Stellar DEX with test XLM (strict-send path payment),
#   - funds the issuer desk's cash reserve,
#   - two lenders deposit into the pool,
#   - a holder gets demo fund shares from the desk faucet and exits some at NAV.
#
# Environment: DEPLOYMENT (default testnet), NETWORK (default testnet),
# ADMIN, LENDER_A, LENDER_B, HOLDER (stellar-cli identities, funded with XLM).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NETWORK="${NETWORK:-testnet}"
ADMIN="${ADMIN:-curb-admin}"
LENDER_A="${LENDER_A:-curb-lender-a}"
LENDER_B="${LENDER_B:-curb-lender-b}"
HOLDER="${HOLDER:-curb-holder}"
DEP="$ROOT/deployments/${DEPLOYMENT:-testnet}.json"
j() { python3 -c "import json; d=json.load(open('$DEP')); print($1)"; }
USDC_ASSET="USDC:$(j "d['usdc']['issuer']")"
FUND_ASSET="$(j "d['fund']['code']"):$(j "d['fund']['issuer']")"
USDC="$(j "d['usdc']['contract']")"
POOL="$(j "d['pool']")"
DESK="$(j "d['desk']")"
net=(--network "$NETWORK")
U=10000000 # 7 decimals
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }

has_line() { # account asset_code
  curl -s "https://horizon-testnet.stellar.org/accounts/$1" | python3 -c "
import json,sys; b=json.load(sys.stdin).get('balances',[])
print(any(x.get('asset_code')=='$2' for x in b))"
}

trust() { # identity asset
  local who="$1" asset="$2"
  if [ "$(has_line "$(stellar keys address "$who")" "${asset%%:*}")" != "True" ]; then
    stellar tx new change-trust --source "$who" "${net[@]}" --line "$asset" >/dev/null
  fi
}

buy_usdc() { # identity xlm
  local who="$1" xlm="$2" quote min
  quote="$(curl -s "https://horizon-testnet.stellar.org/paths/strict-send?source_asset_type=native&source_amount=$xlm&destination_assets=${USDC_ASSET/:/%3A}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["_embedded"]["records"][0]["destination_amount"])')"
  min="$(python3 -c "print(int(float('$quote') * 0.98 * $U))")"
  stellar tx new path-payment-strict-send --source "$who" "${net[@]}" \
    --send-asset native --send-amount "$((xlm * U))" \
    --destination "$(stellar keys address "$who")" --dest-asset "$USDC_ASSET" --dest-min "$min" >/dev/null
  echo "  $who bought ~$quote USDC for $xlm XLM"
}

invoke() { local who="$1" id="$2"; shift 2; stellar contract invoke --id "$id" --source "$who" "${net[@]}" -- "$@" 2>/dev/null; }

step "Testnet USDC from the DEX"
for who in "$ADMIN" "$LENDER_A" "$LENDER_B" "$HOLDER"; do trust "$who" "$USDC_ASSET"; done
buy_usdc "$ADMIN" 7000
buy_usdc "$LENDER_A" 9000
buy_usdc "$LENDER_B" 9000

step "Issuer desk cash reserve"
invoke "$ADMIN" "$USDC" transfer --from "$(stellar keys address "$ADMIN")" --to "$DESK" --amount "$((15000 * U))" >/dev/null
echo "  reserve: $(invoke "$ADMIN" "$DESK" reserve)"

step "Lenders deposit"
invoke "$LENDER_A" "$POOL" deposit --lender "$(stellar keys address "$LENDER_A")" --assets "$((20000 * U))" --min_shares 0 >/dev/null
invoke "$LENDER_B" "$POOL" deposit --lender "$(stellar keys address "$LENDER_B")" --assets "$((15000 * U))" --min_shares 0 >/dev/null
echo "  pool: $(invoke "$ADMIN" "$POOL" state)"

step "A holder exits at NAV"
trust "$HOLDER" "$FUND_ASSET"
invoke "$HOLDER" "$DESK" faucet --holder "$(stellar keys address "$HOLDER")" >/dev/null
SHARES=$((400 * U))
OUT="$(invoke "$HOLDER" "$POOL" quote --shares "$SHARES" | python3 -c 'import json,sys; print(json.load(sys.stdin)["out"])')"
invoke "$HOLDER" "$POOL" exit --holder "$(stellar keys address "$HOLDER")" --shares "$SHARES" --min_out "$OUT" >/dev/null
python3 -c "print(f'  exited 400 shares for {int($OUT)/1e7:,.4f} USDC')"
echo "  pool: $(invoke "$ADMIN" "$POOL" state)"
