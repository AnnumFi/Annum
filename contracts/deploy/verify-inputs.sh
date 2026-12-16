#!/usr/bin/env bash
# Writes the standard JSON input of every Annum contract to contracts/verify/, for explorer verification (Blockscout
# accepts these), and with an address file prints the command that verifies each deployed contract.
#   bash deploy/verify-inputs.sh [broadcast/mainnet.env]
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
mkdir -p verify
ZERO=0x0000000000000000000000000000000000000001
for c in src/RateOracle.sol:RateOracle src/MarginAssets.sol:MarginAssets src/RatePools.sol:RatePools \
  src/AnnumSwaps.sol:AnnumSwaps src/AnnumPositions.sol:AnnumPositions src/AnnumCaps.sol:AnnumCaps src/AnnumLens.sol:AnnumLens \
  src/AnnumOrders.sol:AnnumOrders src/AnnumVault.sol:AnnumVault src/AnnumRateFeed.sol:AnnumRateFeed \
  src/governance/AnnumTimelock.sol:AnnumTimelock src/libraries/SwapsExt.sol:SwapsExt \
  src/token/AnnumSplitter.sol:AnnumSplitter src/token/AnnumBurnPot.sol:AnnumBurnPot \
  src/series/AnnumSeriesFactory.sol:AnnumSeriesFactory src/series/AnnumSeries.sol:AnnumSeries \
  src/series/AnnumPrincipal.sol:AnnumPrincipal src/series/AnnumImpliedRate.sol:AnnumImpliedRate \
  src/series/AnnumImpliedRate.sol:AnnumSeriesRateFeed; do
  name=${c##*:}
  [ -f "${c%%:*}" ] || continue
  forge verify-contract "$ZERO" "$c" --show-standard-json-input > "verify/$name.json"
  echo "verify/$name.json $(wc -c < "verify/$name.json" | tr -d ' ') bytes"
done
[ -n "${1:-}" ] || exit 0
set -a; source "$1"; set +a
echo
echo "Verify on Blockscout once deployed (constructor arguments are read from the chain by the explorer when it can,"
echo "otherwise pass --constructor-args with the values the deploy used):"
for v in ANNUM_TIMELOCK:AnnumTimelock ANNUM_RATES:RateOracle ANNUM_MARGIN:MarginAssets ANNUM_POOLS:RatePools ANNUM_SWAPS:AnnumSwaps ANNUM_CAPS:AnnumCaps ANNUM_LENS:AnnumLens ANNUM_ORDERS:AnnumOrders ANNUM_VAULTS:AnnumVault ANNUM_SERIES_FACTORY:AnnumSeriesFactory ANNUM_IMPLIED_RATE:AnnumImpliedRate; do
  var=${v%%:*}; name=${v##*:}
  [ -n "${!var:-}" ] || continue
  for a in ${!var//,/ }; do
    echo "forge verify-contract $a $name --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/"
  done
done
# Every series the factory has created, its Principal token and its rate feed, with their constructor arguments read
# back from the chain (the factory deployed them, so the explorer cannot see the arguments by itself).
[ -n "${ANNUM_SERIES_FACTORY:-}" ] || exit 0
RPC="${RPC_URL:-https://rpc.mainnet.chain.robinhood.com}"
MORPHO=$(cast call "$ANNUM_SERIES_FACTORY" 'morpho()(address)' --rpc-url "$RPC")
for s in $(cast call "$ANNUM_SERIES_FACTORY" 'seriesList()(address[])' --rpc-url "$RPC" | tr -d '[],'); do
  market=$(cast call "$s" 'market()(bytes32)' --rpc-url "$RPC")
  maturity=$(cast call "$s" 'maturity()(uint256)' --rpc-url "$RPC" | cut -d' ' -f1)
  p=$(cast call "$s" 'params()((address,address,address,address,uint256))' --rpc-url "$RPC" | tr -d ' ')
  pt=$(cast call "$s" 'principal()(address)' --rpc-url "$RPC")
  feed=$(cast call "$ANNUM_SERIES_FACTORY" 'feedOf(address)(address)' "$s" --rpc-url "$RPC")
  yn=$(cast call "$s" 'name()(string)' --rpc-url "$RPC"); ys=$(cast call "$s" 'symbol()(string)' --rpc-url "$RPC")
  pn=$(cast call "$pt" 'name()(string)' --rpc-url "$RPC"); ps=$(cast call "$pt" 'symbol()(string)' --rpc-url "$RPC")
  fd=$(cast call "$feed" 'description()(string)' --rpc-url "$RPC")
  args=$(cast abi-encode 'f(address,address,bytes32,(address,address,address,address,uint256),uint256,string,string,string,string)' "$ANNUM_SERIES_FACTORY" "$MORPHO" "$market" "$p" "$maturity" "$(echo "$yn" | tr -d '"')" "$(echo "$ys" | tr -d '"')" "$(echo "$pn" | tr -d '"')" "$(echo "$ps" | tr -d '"')")
  echo "forge verify-contract $s AnnumSeries --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/ --constructor-args $args"
  echo "forge verify-contract $pt AnnumPrincipal --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/ --constructor-args $(cast abi-encode 'f(string,string)' "$(echo "$pn" | tr -d '"')" "$(echo "$ps" | tr -d '"')")"
  echo "forge verify-contract $feed AnnumSeriesRateFeed --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/ --constructor-args $(cast abi-encode 'f(address,address,string)' "$ANNUM_IMPLIED_RATE" "$s" "$(echo "$fd" | tr -d '"')")"
done
