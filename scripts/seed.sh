#!/usr/bin/env bash
# Puts real activity on a fresh deployment:
#   - buys testnet USDC on the Stellar DEX with test XLM (strict-send path payment),
#   - funds the issuer desk's cash reserve,
#   - two lenders deposit into the pool,
#   - a holder gets demo fund shares from the desk faucet and exits some at NAV.
#
# Environment: DEPLOYMENT (default testnet), NETWORK (default testnet), and
# who does what (stellar-cli identities funded with test XLM, then amounts):
#   BUY       "identity:xlm ..."   who swaps test XLM for USDC on the DEX
#   RESERVE   "identity:usdc"      who funds the desk's cash reserve
#   DEPOSITS  "identity:usdc ..."  lenders and what they deposit
#   HOLDER, EXIT_SHARES            who takes demo shares and exits, and how many
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NETWORK="${NETWORK:-testnet}"
BUY="${BUY:-curb-admin:7000 curb-lender-a:9000 curb-lender-b:9000}"
RESERVE="${RESERVE:-curb-admin:15000}"
DEPOSITS="${DEPOSITS:-curb-lender-a:20000 curb-lender-b:15000}"
HOLDER="${HOLDER:-curb-holder}"
EXIT_SHARES="${EXIT_SHARES:-400}"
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
for pair in $BUY $RESERVE $DEPOSITS; do trust "${pair%%:*}" "$USDC_ASSET"; done
trust "$HOLDER" "$USDC_ASSET"
for pair in $BUY; do buy_usdc "${pair%%:*}" "${pair#*:}"; done

step "Issuer desk cash reserve"
who="${RESERVE%%:*}"
invoke "$who" "$USDC" transfer --from "$(stellar keys address "$who")" --to "$DESK" --amount "$((${RESERVE#*:} * U))" >/dev/null
echo "  reserve: $(invoke "$who" "$DESK" reserve)"

step "Lenders deposit"
for pair in $DEPOSITS; do
  who="${pair%%:*}"
  invoke "$who" "$POOL" deposit --lender "$(stellar keys address "$who")" --assets "$((${pair#*:} * U))" --min_shares 0 >/dev/null
  echo "  $who deposited ${pair#*:} USDC"
done
echo "  pool: $(invoke "$HOLDER" "$POOL" state)"

step "A holder exits at NAV"
trust "$HOLDER" "$FUND_ASSET"
invoke "$HOLDER" "$DESK" faucet --holder "$(stellar keys address "$HOLDER")" >/dev/null
SHARES=$((EXIT_SHARES * U))
OUT="$(invoke "$HOLDER" "$POOL" quote --shares "$SHARES" | python3 -c 'import json,sys; print(json.load(sys.stdin)["out"])')"
invoke "$HOLDER" "$POOL" exit --holder "$(stellar keys address "$HOLDER")" --shares "$SHARES" --min_out "$OUT" >/dev/null
python3 -c "print(f'  exited $EXIT_SHARES shares for {int($OUT)/1e7:,.4f} USDC')"
echo "  pool: $(invoke "$HOLDER" "$POOL" state)"
