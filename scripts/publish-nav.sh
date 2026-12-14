#!/usr/bin/env bash
# Publishes today's NAV for the demo fund.
#
# The demo fund behaves like a T-bill money fund: NAV 1.0412 on
# 2026-12-14 (when Curb started), accruing at 4.15% a year after that.
# Real funds publish one NAV a day; so does this.
#
# Environment: FEED (contract id; read from deployments/<DEPLOYMENT>.json if unset),
# PUBLISHER (identity the feed accepts prints from, default curb-admin), NETWORK (default testnet).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NETWORK="${NETWORK:-testnet}"
PUBLISHER="${PUBLISHER:-curb-admin}"
FEED="${FEED:-$(python3 -c "import json; print(json.load(open('$ROOT/deployments/${DEPLOYMENT:-testnet}.json'))['feed'])")}"

read -r PRICE AT <<<"$(python3 - <<'PY'
import time
inception, nav0, apy = 1797206400, 1.0412, 0.0415   # 2026-12-14 00:00 UTC
now = int(time.time()) - 30                          # stay behind the ledger clock
years = max(0, now - inception) / (365 * 86400)
nav = nav0 * (1 + apy) ** years
print(round(nav * 10**14), now)
PY
)"
stellar contract invoke --id "$FEED" --source "$PUBLISHER" --network "$NETWORK" -- \
  publish --price "$PRICE" --timestamp "$AT" >/dev/null
python3 -c "print(f'  NAV {$PRICE/1e14:.6f} published at $AT')"
