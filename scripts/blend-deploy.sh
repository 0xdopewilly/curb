#!/usr/bin/env bash
# Stands up a Blend v2 lending pool that lends USDC against the fund share,
# priced by Curb's NAV feed, and records it under "blend" in the deployment.
#
#   DEPLOYMENT=testnet ADMIN=curb-admin scripts/blend-deploy.sh <oracle.wasm>
#
# Every Blend contract here is Blend's own code, deployed from the Wasm Blend
# installed on testnet (blend-capital/blend-utils, testnet.contracts.json), so
# `stellar contract info` on any of them shows the same hash as Blend's:
#
#   pool          a41fc53d…  (lendingPoolV2)
#   pool factory  31328050…  (poolFactoryV2)
#   backstop      c1f4502a…  (backstopV2)
#   emitter       438a5528…
#   comet LP      Blend's comet factory, CDX2TKEL…
#
# Why a backstop of our own: a Blend pool only goes active once its backstop
# holds enough of the backstop LP (bal_blnd^4 * bal_usdc >= 100k^5 in whole
# units). On Blend's shared testnet backstop that is about $64k of BLND:USDC
# LP, more than Blend's faucet hands out. Our own backstop takes an LP of a
# test token (BACKSTOP) and 20 USDC, which meets the same rule.
#
# The one contract that is not Blend's is the oracle (contracts/blend-oracle):
# the fund at the feed's NAV, USDC at one. Pass the Wasm that CI built (the
# `wasm` artifact) so the deployed-equals-built check holds.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEPLOYMENT="${DEPLOYMENT:-testnet}"
ADMIN="${ADMIN:-curb-admin}"
NETWORK="${NETWORK:-testnet}"
ORACLE_WASM="${1:?usage: blend-deploy.sh <curb_blend_oracle.wasm from CI>}"
FILE="$ROOT/deployments/$DEPLOYMENT.json"

POOL_HASH=a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e
FACTORY_HASH=31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9
BACKSTOP_HASH=c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2
EMITTER_HASH=438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89
COMET_HASH=8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36
COMET_FACTORY=CDX2TKELFKHP2MWISDCXWWZ73CL7F57GHYRJAWJWNOTLNJNNM7XLT4JY

say() { printf '%s  %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
json() { python3 -c "import json,sys; d=json.load(open('$FILE')); print(eval(sys.argv[1]))" "$1"; }
call() { stellar contract invoke --id "$1" --source "$ADMIN" --network "$NETWORK" -- "${@:2}"; }
salt() { python3 -c "import secrets; print(secrets.token_hex(32))"; }
future_id() { stellar contract id wasm --salt "$1" --source-account "$ADMIN" --network "$NETWORK"; }

ADMIN_G="$(stellar keys address "$ADMIN")"
USDC="$(json "d['usdc']['contract']")"
FUND="$(json "d['fund']['contract']")"
FEED="$(json "d['feed']")"
DESK="$(json "d['desk']")"
START="$(curl -s -X POST https://soroban-testnet.stellar.org -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["sequence"])')"

# 1. The backstop LP: 80% BACKSTOP (a test token the admin issues), 20% USDC.
say "backstop token"
BK_ASSET="BACKSTOP:$ADMIN_G"
BK="$(stellar contract id asset --asset "$BK_ASSET" --network "$NETWORK")"
stellar contract asset deploy --asset "$BK_ASSET" --source "$ADMIN" --network "$NETWORK" >/dev/null 2>&1 || true
say "comet LP (Blend's comet factory)"
COMET="$(call "$COMET_FACTORY" new_c_pool --salt "$(salt)" --controller "$ADMIN_G" \
  --tokens "[\"$BK\",\"$USDC\"]" --weights '["8000000","2000000"]' \
  --balances '["20000000000000","200000000"]' --swap_fee 30000 | tr -d '"')"

# 2. Emitter, factory and backstop point at each other, so take their
#    addresses first and deploy into them.
EM_SALT="$(salt)"; FA_SALT="$(salt)"; BS_SALT="$(salt)"
EMITTER="$(future_id "$EM_SALT")"; FACTORY="$(future_id "$FA_SALT")"; BACKSTOP="$(future_id "$BS_SALT")"
say "emitter $EMITTER"
stellar contract deploy --wasm-hash "$EMITTER_HASH" --salt "$EM_SALT" --source "$ADMIN" --network "$NETWORK" >/dev/null
say "pool factory $FACTORY"
stellar contract deploy --wasm-hash "$FACTORY_HASH" --salt "$FA_SALT" --source "$ADMIN" --network "$NETWORK" -- \
  --pool_init_meta "{\"backstop\":\"$BACKSTOP\",\"blnd_id\":\"$BK\",\"pool_hash\":\"$POOL_HASH\"}" >/dev/null
say "backstop $BACKSTOP"
stellar contract deploy --wasm-hash "$BACKSTOP_HASH" --salt "$BS_SALT" --source "$ADMIN" --network "$NETWORK" -- \
  --backstop_token "$COMET" --emitter "$EMITTER" --blnd_token "$BK" --usdc_token "$USDC" \
  --pool_factory "$FACTORY" --drop_list '[]' >/dev/null
call "$EMITTER" initialize --blnd_token "$BK" --backstop "$BACKSTOP" --backstop_token "$COMET" >/dev/null

# 3. The oracle, then the pool through Blend's factory.
say "oracle"
ORACLE="$(stellar contract deploy --wasm "$ORACLE_WASM" --source "$ADMIN" --network "$NETWORK" -- --feed "$FEED")"
say "pool"
POOL="$(call "$FACTORY" deploy --admin "$ADMIN_G" --name "Curb TBILL-D" --salt "$(salt)" --oracle "$ORACLE" \
  --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0 | tr -d '"')"

# 4. Reserves, set at once while the pool is in setup.
#    USDC: lent out, not collateral. A steep base rate (just under 100% a
#    year) so a loan opened at its limit slips under it within minutes.
#    Fund: collateral at 90% of NAV, never lent (l_factor 0).
reserve() { call "$POOL" queue_set_reserve --asset "$1" --metadata "$2" >/dev/null; call "$POOL" set_reserve --asset "$1" >/dev/null; }
say "reserves"
reserve "$USDC" '{"index":0,"decimals":7,"c_factor":0,"l_factor":10000000,"util":8000000,"max_util":9500000,"r_base":9999999,"r_one":500000,"r_two":5000000,"r_three":10000000,"reactivity":0,"supply_cap":"100000000000000000","enabled":true}'
reserve "$FUND" '{"index":1,"decimals":7,"c_factor":9000000,"l_factor":0,"util":5000000,"max_util":9000000,"r_base":1000,"r_one":0,"r_two":0,"r_three":0,"reactivity":0,"supply_cap":"100000000000000000","enabled":true}'

# 5. The fund share is AUTH_REQUIRED: the pool must be allowed to hold it.
say "desk approves the pool"
call "$DESK" approve --holder "$POOL" >/dev/null

# 6. Backstop deposit, then switch the pool on.
say "backstop deposit"
LP="$(call "$COMET" balance --id "$ADMIN_G" | tr -d '"')"
call "$BACKSTOP" deposit --from "$ADMIN_G" --pool_address "$POOL" --amount "$LP" >/dev/null
call "$POOL" set_status --pool_status 0 >/dev/null

python3 - "$FILE" <<EOF
import json, sys
p = sys.argv[1]
d = json.load(open(p))
d["blend"] = {
    "pool": "$POOL", "blendOracle": "$ORACLE", "backstop": "$BACKSTOP",
    "factory": "$FACTORY", "emitter": "$EMITTER", "comet": "$COMET",
    "backstopToken": "$BK", "admin": "$ADMIN_G",
    "deployedAt": "$(date -u +%FT%TZ)", "startLedger": $START,
    "wasm": {"pool": "$POOL_HASH", "factory": "$FACTORY_HASH",
             "backstop": "$BACKSTOP_HASH", "emitter": "$EMITTER_HASH",
             "comet": "$COMET_HASH"},
}
open(p, "w").write(json.dumps(d, indent=2, ensure_ascii=False) + "\n")
EOF
say "done: pool $POOL"
