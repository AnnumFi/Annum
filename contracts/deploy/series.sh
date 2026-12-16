#!/usr/bin/env bash
# Phase one, Principal and Yield: the implied rate and the series factory, from the deployer wallet, on top of the core
# deployment in broadcast/${NAME:-mainnet}.env. The factory lists every market RateOracle lists and is handed to the
# timelock; its admin accepts with ./deploy/accept.sh. Series are created by the rule, by anyone (the keeper does it).
#   ./deploy/series.sh <deployer> <guardian> [--broadcast]
# Without --broadcast nothing is sent (a dry run). The address file keeps every line it had and gains
# ANNUM_SERIES_FACTORY and ANNUM_IMPLIED_RATE.
cd "$(dirname "$0")/.."
source deploy/lib.sh
need_addr deployer "${1:-}"; need_addr guardian "${2:-}"
OUT="broadcast/${NAME:-mainnet}.env"
[ -r "$OUT" ] || { echo "no core deployment at $OUT: run ./deploy/core.sh first"; exit 1; }
set -a; source "$OUT"; set +a
if [ -n "${ANNUM_SERIES_FACTORY:-}" ] && [ "$(cast code "$ANNUM_SERIES_FACTORY" --rpc-url "$RPC")" != "0x" ]; then
  echo "$OUT already names a live series factory ($ANNUM_SERIES_FACTORY)"; exit 1
fi
export OUT GUARDIAN=$2
step1 "$1" guardian "$GUARDIAN" timelock "$ANNUM_TIMELOCK" "rate oracle" "$ANNUM_RATES" pools "$ANNUM_POOLS"
run_script script/Series.s.sol:DeploySeries "$1" "${3:-}"
[ "${3:-}" = "--broadcast" ] || exit 0
echo "4/4  read back from the chain ($OUT)"
set -a; source "$OUT"; set +a
echo "     series factory $ANNUM_SERIES_FACTORY pending owner $(cast call "$ANNUM_SERIES_FACTORY" 'pendingOwner()(address)' --rpc-url "$RPC") guardian $(cast call "$ANNUM_SERIES_FACTORY" 'guardian()(address)' --rpc-url "$RPC")"
echo "     markets listed $(cast call "$ANNUM_SERIES_FACTORY" 'marketCount()(uint256)' --rpc-url "$RPC"), schedule $(cast call "$ANNUM_SERIES_FACTORY" 'schedule()(uint256[])' --rpc-url "$RPC")"
echo "     implied rate $ANNUM_IMPLIED_RATE pools $(cast call "$ANNUM_IMPLIED_RATE" 'pools()(address)' --rpc-url "$RPC")"
