#!/usr/bin/env bash
# The timelock's admin takes ownership of every contract the deploys handed to it (the series factory too, once
# ./deploy/series.sh ran).
#   ./deploy/accept.sh <admin> [--broadcast]        (reads broadcast/${NAME:-mainnet}.env)
cd "$(dirname "$0")/.."
source deploy/lib.sh
need_addr admin "${1:-}"
set -a; source "broadcast/${NAME:-mainnet}.env"; set +a
step1 "$1" timelock "$ANNUM_TIMELOCK"
run_script script/Deploy.s.sol:AcceptOwnership "$1" "${2:-}"
[ "${2:-}" = "--broadcast" ] || exit 0
echo "4/4  read back"
for v in ANNUM_RATES ANNUM_MARGIN ANNUM_POOLS ANNUM_SWAPS ANNUM_CAPS ANNUM_VAULTS ANNUM_SERIES_FACTORY; do
  val=${!v:-}
  for a in ${val//,/ }; do
    echo "     $v $a owner $(cast call "$a" 'owner()(address)' --rpc-url "$RPC")"
  done
done
