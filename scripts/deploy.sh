#!/usr/bin/env bash
# Deploys a complete Curb stack and writes its addresses to deployments/<name>.json:
#
#   1. a demo fund token: a classic asset with AUTH_REQUIRED, AUTH_REVOCABLE
#      and AUTH_CLAWBACK_ENABLED, wrapped in its Stellar Asset Contract;
#   2. the NAV feed (SEP-40) and a first NAV print;
#   3. the mock issuer desk, made admin of the fund token;
#   4. the Curb pool, approved by the desk to hold fund shares.
#
# Cash is real testnet USDC (Circle's test issuer), not a mock.
#
# Usage:  scripts/deploy.sh [weekly|rapid]
#   weekly  US fund hours: weekdays 09:00-16:00 ET, T+1 settlement (default)
#   rapid   a 3-minute window every 10 minutes, settling 5 minutes later,
#           so a whole exit -> redeem -> settle cycle fits in a coffee break
#
# Environment (all optional):
#   NETWORK  stellar-cli network name             (default: testnet)
#   ADMIN    identity that deploys and administers (default: curb-admin)
#   ISSUER   identity that issues the fund token   (default: curb-issuer)
#   CODE     fund token asset code                 (default: TBILLD)
#   LABEL    how the app shows the token           (default: TBILL‑D)
#   PUBLISHER  identity allowed to publish NAV     (default: ADMIN)
#   DEPLOYMENT  deployments/<DEPLOYMENT>.json       (default: testnet or testnet-rapid)
set -euo pipefail

SCHEDULE_KIND="${1:-weekly}"
NETWORK="${NETWORK:-testnet}"
ADMIN="${ADMIN:-curb-admin}"
ISSUER="${ISSUER:-curb-issuer}"
CODE="${CODE:-TBILLD}"
LABEL="${LABEL:-TBILL‑D}"
PUBLISHER="${PUBLISHER:-$ADMIN}"
USDC_ISSUER="GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"

case "$SCHEDULE_KIND" in
  weekly)
    SCHEDULE='{"Weekly":{"utc_offset_secs":-18000,"open_secs":32400,"close_secs":57600}}'
    DEPLOYMENT="${DEPLOYMENT:-testnet}" ;;
  rapid)
    SCHEDULE='{"Rapid":{"period_secs":600,"open_secs":180,"settle_secs":300}}'
    DEPLOYMENT="${DEPLOYMENT:-testnet-rapid}" ;;
  *) echo "usage: $0 [weekly|rapid]" >&2; exit 1 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WASM="$ROOT/target/wasm32v1-none/release"
OUT="$ROOT/deployments/$DEPLOYMENT.json"
net=(--network "$NETWORK")
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }

ADMIN_ADDR="$(stellar keys address "$ADMIN")"
START_LEDGER="$(curl -s https://horizon-testnet.stellar.org/ | python3 -c 'import json,sys; print(json.load(sys.stdin)["history_latest_ledger"])')"
ISSUER_ADDR="$(stellar keys address "$ISSUER")"
PUBLISHER_ADDR="$(stellar keys address "$PUBLISHER")"

step "Building contracts"
(cd "$ROOT" && stellar contract build --quiet 2>/dev/null || stellar contract build)

step "Fund token $CODE: issuer flags (required, revocable, clawback)"
flags="$(curl -s "https://horizon-testnet.stellar.org/accounts/$ISSUER_ADDR" | python3 -c 'import json,sys; f=json.load(sys.stdin)["flags"]; print(int(f["auth_required"]) and int(f["auth_revocable"]))')"
if [ "$flags" != "1" ]; then
  stellar tx new set-options --source "$ISSUER" "${net[@]}" \
    --set-required --set-revocable --set-clawback-enabled >/dev/null
fi

step "Stellar Asset Contracts"
FUND="$(stellar contract id asset --asset "$CODE:$ISSUER_ADDR" "${net[@]}")"
USDC="$(stellar contract id asset --asset "USDC:$USDC_ISSUER" "${net[@]}")"
stellar contract asset deploy --asset "$CODE:$ISSUER_ADDR" --source "$ISSUER" "${net[@]}" >/dev/null 2>&1 \
  || echo "  $CODE SAC already deployed"
stellar contract asset deploy --asset "USDC:$USDC_ISSUER" --source "$ADMIN" "${net[@]}" >/dev/null 2>&1 \
  || echo "  USDC SAC already deployed"
echo "  fund $FUND"
echo "  usdc $USDC"

step "NAV feed (SEP-40, 14 decimals, daily)"
FEED="$(stellar contract deploy --wasm "$WASM/curb_nav_feed.wasm" --source "$ADMIN" "${net[@]}" -- \
  --admin "$ADMIN_ADDR" --publisher "$PUBLISHER_ADDR" \
  --base "{\"Stellar\":\"$USDC\"}" --asset "{\"Stellar\":\"$FUND\"}" \
  --decimals 14 --resolution 86400 --max_step_bps 1000)"
echo "  feed $FEED"
FEED="$FEED" PUBLISHER="$PUBLISHER" NETWORK="$NETWORK" "$ROOT/scripts/publish-nav.sh"

step "Issuer desk (mock) on a $SCHEDULE_KIND schedule"
DESK="$(stellar contract deploy --wasm "$WASM/curb_issuer_desk.wasm" --source "$ADMIN" "${net[@]}" -- \
  --admin "$ADMIN_ADDR" --fund "$FUND" --usdc "$USDC" --feed "$FEED" \
  --schedule "$SCHEDULE" --max_nav_age_secs 345600 \
  --faucet '{"amount":"10000000000","cooldown_secs":86400}')"
echo "  desk $DESK"
stellar contract invoke --id "$FUND" --source "$ISSUER" "${net[@]}" -- set_admin --new_admin "$DESK" >/dev/null
echo "  desk now administers $CODE"

step "Curb pool"
POOL="$(stellar contract deploy --wasm "$WASM/curb_pool.wasm" --source "$ADMIN" "${net[@]}" -- \
  --admin "$ADMIN_ADDR" --usdc "$USDC" --fund "$FUND" --feed "$FEED" --desk "$DESK" \
  --fee '{"base_bps":4,"slope_bps":30}' \
  --guard '{"max_nav_age_secs":93600,"max_nav_move_bps":50}')"
echo "  pool $POOL"
stellar contract invoke --id "$DESK" --source "$ADMIN" "${net[@]}" -- approve --holder "$POOL" >/dev/null
echo "  desk approved the pool to hold $CODE"

cat > "$OUT" <<JSON
{
  "network": "$NETWORK",
  "schedule": "$SCHEDULE_KIND",
  "admin": "$ADMIN_ADDR",
  "usdc": { "code": "USDC", "issuer": "$USDC_ISSUER", "contract": "$USDC" },
  "fund": { "code": "$CODE", "issuer": "$ISSUER_ADDR", "contract": "$FUND" },
  "label": "$LABEL",
  "publisher": "$PUBLISHER_ADDR",
  "feed": "$FEED",
  "desk": "$DESK",
  "pool": "$POOL",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "startLedger": $START_LEDGER
}
JSON
step "Done: $OUT"
cat "$OUT"
