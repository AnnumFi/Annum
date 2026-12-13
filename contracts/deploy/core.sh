#!/usr/bin/env bash
# Every Annum contract, configured and handed to the timelock, from the deployer wallet.
#   ./deploy/core.sh <deployer> <timelock admin> <guardian> [--broadcast]
# MARKETS (comma separated Morpho market ids) picks the markets to list; the default is the five largest USDG markets.
# Without --broadcast nothing is sent (a dry run). After it, the admin accepts with ./deploy/accept.sh.
cd "$(dirname "$0")/.."
source deploy/lib.sh
need_addr deployer "${1:-}"; need_addr admin "${2:-}"; need_addr guardian "${3:-}"
export ADMIN=$2 GUARDIAN=$3 OUT="broadcast/${NAME:-mainnet}.env"
step1 "$1" admin "$ADMIN" guardian "$GUARDIAN"
run_script script/Deploy.s.sol:Deploy "$1" "${4:-}"
[ "${4:-}" = "--broadcast" ] || exit 0
echo "4/4  read back from the chain ($OUT)"
set -a; source "$OUT"; set +a
echo "     timelock $ANNUM_TIMELOCK admin $(cast call "$ANNUM_TIMELOCK" 'admin()(address)' --rpc-url "$RPC") delay $(cast call "$ANNUM_TIMELOCK" 'delay()(uint256)' --rpc-url "$RPC")"
for v in ANNUM_RATES ANNUM_MARGIN ANNUM_POOLS ANNUM_SWAPS ANNUM_CAPS ANNUM_VAULTS; do
  for a in ${!v//,/ }; do
    echo "     $v $a pending owner $(cast call "$a" 'pendingOwner()(address)' --rpc-url "$RPC")"
  done
done
