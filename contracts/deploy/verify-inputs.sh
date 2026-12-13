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
  src/token/AnnumSplitter.sol:AnnumSplitter src/token/AnnumBurnPot.sol:AnnumBurnPot; do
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
for v in ANNUM_TIMELOCK:AnnumTimelock ANNUM_RATES:RateOracle ANNUM_MARGIN:MarginAssets ANNUM_POOLS:RatePools ANNUM_SWAPS:AnnumSwaps ANNUM_CAPS:AnnumCaps ANNUM_LENS:AnnumLens ANNUM_ORDERS:AnnumOrders ANNUM_VAULTS:AnnumVault; do
  var=${v%%:*}; name=${v##*:}
  [ -n "${!var:-}" ] || continue
  for a in ${!var//,/ }; do
    echo "forge verify-contract $a $name --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/"
  done
done
