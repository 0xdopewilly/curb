#!/usr/bin/env bash
# Checks that every contract in deployments/*.json is, byte for byte, the Wasm
# this repo builds. Run `stellar contract build` first.
#
#   scripts/verify-deployed.sh
#
# Fetches each contract's code from the network and compares SHA-256 hashes.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

field() { grep -o "\"$1\": *\"[^\"]*\"" "$2" | head -1 | cut -d'"' -f4; }

bad=0
for dep in deployments/*.json; do
  name=$(basename "$dep" .json)
  network=$(field network "$dep")
  for pair in pool:curb_pool feed:curb_nav_feed desk:curb_issuer_desk \
              pair:curb_demo_pair dex:curb_demo_market curb:curb_demo_market \
              blendOracle:curb_blend_oracle; do
    id=$(field "${pair%%:*}" "$dep")
    [ -n "$id" ] || continue  # a stack without the lending demo or Blend
    built=target/wasm32v1-none/release/${pair#*:}.wasm
    [ -f "$built" ] || { echo "missing $built: run stellar contract build"; exit 1; }
    for try in 1 2 3; do
      stellar contract fetch --id "$id" --network "$network" -o "$tmp/live.wasm" 2>/dev/null && break
      [ "$try" = 3 ] && { echo "could not fetch $id from $network"; exit 1; }
      sleep 5
    done
    want=$(sha256sum "$built" | cut -c1-64)
    got=$(sha256sum "$tmp/live.wasm" | cut -c1-64)
    if [ "$want" = "$got" ]; then verdict=match; else verdict=DIFFERENT; bad=1; fi
    printf '%-14s %-5s %s  %s  %s\n' "$name" "${pair%%:*}" "${id:0:8}…" "${got:0:16}" "$verdict"
  done
done
exit $bad
