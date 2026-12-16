#!/usr/bin/env bash
# Principal and Yield (phase one) on a local copy of Robinhood Chain, end to end: anvil forks the chain, the phase one
# deploy script runs on top of Annum's live core contracts, anvil's own accounts get USDG, and the engine (with its
# keepers) and the site run against the fork. Nothing is sent to the real chain and no key is read or used: anvil holds
# its accounts unlocked, and every command here refuses any node but the local one.
#
#   scripts/phase1-local.sh          start it all and keep it running (Ctrl-C stops everything)
#   scripts/phase1-local.sh walk     against the running setup: split, a week passes, claim, recombine half, maturity,
#                                    redeem, with a check at every step (moves the fork's clock past the first series)
#   scripts/phase1-local.sh wallet   print the path of the browser wallet for recording the site (see below)
#
# Phase one goes on top of the live core contracts, read from contracts/broadcast/mainnet.env (ANNUM_CORE_ENV names
# another address file); with none on this machine the core is deployed on the fork first.
# Ports: anvil 8545, engine 8788, site 3400 (ANVIL_PORT, ENGINE_PORT, SITE_PORT change them). The site is a production
# build (next build, next start) so a recording shows no development overlay. Accounts (anvil's own, their code cleared
# on the fork because the real chain carries delegations on them):
#   0 0xf39F...2266 deployer   1 0x7099...79C8 guardian   2 0x3C44...93BC keeper
#   3 0x90F7...b906 the visitor (1,000,000 USDG)           4 0x15d3...6A65 liquidity in the USDe vault (2,000,000 USDG)
# The browser wallet (scripts/phase1-wallet.js) is a window.ethereum for a headless browser: inject it before the page
# loads (CDP Page.addScriptToEvaluateOnNewDocument) and the site's Connect wallet signs as account 3 through anvil.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.foundry/bin:$PATH"
ANVIL_PORT=${ANVIL_PORT:-8545}; ENGINE_PORT=${ENGINE_PORT:-8788}; SITE_PORT=${SITE_PORT:-3400}
RPC="http://127.0.0.1:$ANVIL_PORT"
FORK_URL=https://rpc.mainnet.chain.robinhood.com
ACCTS=(0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC 0x90F79bf6EB2c4f870365E785982E1f101E93b906 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65)
DEPLOYER=${ACCTS[0]} GUARDIAN=${ACCTS[1]} KEEPER=${ACCTS[2]} VISITOR=${ACCTS[3]} LP=${ACCTS[4]}
USDG=0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
MORPHO=0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010
ENV_FILE="$ROOT/contracts/broadcast/local.env"
LOGS="$ROOT/.phase1-local"
mkdir -p "$LOGS"

case "${1:-start}" in
  wallet) echo "$ROOT/scripts/phase1-wallet.js"; exit 0 ;;
  walk)
    cd "$ROOT/engine"
    ANNUM_RPC_URL="$RPC" ANNUM_RPC_ONLY=1 ENGINE="http://127.0.0.1:$ENGINE_PORT" SITE="http://127.0.0.1:$SITE_PORT" VISITOR=$VISITOR \
      exec nice -n 10 npx tsx scripts/phase1-walk.ts ;;
  start) ;;
  *) echo "usage: scripts/phase1-local.sh [start|walk|wallet]"; exit 1 ;;
esac

pids=()
stop() { for p in "${pids[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done; }
trap stop EXIT INT TERM
rpc() { curl -s -X POST -H 'content-type: application/json' --data "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\",\"params\":$2}" "$RPC"; }
up() { for _ in $(seq 1 "${2:-240}"); do curl -s -o /dev/null "$1" && return 0; sleep 0.5; done; echo "$1 did not answer"; exit 1; }

echo "1/6  anvil: a fork of Robinhood Chain on $RPC"
nice -n 10 anvil --fork-url "$FORK_URL" --chain-id 4663 --port "$ANVIL_PORT" --silent > "$LOGS/anvil.log" 2>&1 &
pids+=($!)
for _ in $(seq 1 120); do rpc eth_chainId '[]' | grep -q 0x1237 && break; sleep 0.5; done
[ "$(cast chain-id --rpc-url "$RPC")" = 4663 ] || { echo "the fork is not Robinhood Chain"; exit 1; }
rpc anvil_mine '["0x1"]' > /dev/null
for a in "${ACCTS[@]}"; do rpc anvil_setCode "[\"$a\",\"0x\"]" > /dev/null; done
echo "     forked at block $(cast block-number --rpc-url "$RPC"), $(date -u -r "$(cast block latest -f timestamp --rpc-url "$RPC")" '+%d %b %Y %H:%M UTC')"

echo "2/6  the core contracts as they are on chain, and phase one deployed on top"
CORE_ENV=${ANNUM_CORE_ENV:-$ROOT/contracts/broadcast/mainnet.env}
if [ -r "$CORE_ENV" ]; then
  grep -v -E '^ANNUM_(SERIES_FACTORY|IMPLIED_RATE)=' "$CORE_ENV" > "$ENV_FILE"
  echo "     core: the live deployment ($CORE_ENV)"
else
  # no address file of the live deployment on this machine: deploy the core here first, to the fork only, and let its
  # 6 hour average start (it is ready after 90 minutes)
  rm -f "$ENV_FILE"
  (cd "$ROOT/contracts" && NAME=local RPC_URL="$RPC" UNLOCKED=1 ./deploy/core.sh "$DEPLOYER" "$GUARDIAN" "$GUARDIAN" --broadcast) > "$LOGS/core.log"
  rpc evm_increaseTime '["0x1c20"]' > /dev/null; rpc anvil_mine '["0x1"]' > /dev/null
  echo "     core: deployed on the fork (no address file at $CORE_ENV), two hours passed for its average"
fi
(cd "$ROOT/contracts" && NAME=local RPC_URL="$RPC" UNLOCKED=1 ./deploy/series.sh "$DEPLOYER" "$GUARDIAN" --broadcast) | tee "$LOGS/series.log" | grep -E "^ *(series factory|markets listed|implied rate)" || { echo "the deploy failed: $LOGS/series.log"; exit 1; }

echo "3/6  USDG for the visitor and the liquidity provider (from Morpho's own balance, on the fork only)"
rpc anvil_impersonateAccount "[\"$MORPHO\"]" > /dev/null
rpc anvil_setBalance "[\"$MORPHO\",\"0x56BC75E2D63100000\"]" > /dev/null
cast send "$USDG" 'transfer(address,uint256)' "$VISITOR" 1000000000000 --from "$MORPHO" --unlocked --rpc-url "$RPC" > /dev/null
cast send "$USDG" 'transfer(address,uint256)' "$LP" 2000000000000 --from "$MORPHO" --unlocked --rpc-url "$RPC" > /dev/null
rpc anvil_stopImpersonatingAccount "[\"$MORPHO\"]" > /dev/null
echo "     visitor $VISITOR holds $(cast call "$USDG" 'balanceOf(address)(uint256)' "$VISITOR" --rpc-url "$RPC" | cut -d' ' -f1) USDG units"

set -a; source "$ENV_FILE"; set +a
VAULT=${ANNUM_VAULTS%%,*}
if [ "${LIQUIDITY:-1}" = 1 ] && [ -n "$VAULT" ]; then
  echo "     liquidity: 2,000,000 USDG into the first market's vault, spread over its pools (so the implied rate reads the pools)"
  cast send "$USDG" 'approve(address,uint256)' "$VAULT" 2000000000000 --from "$LP" --unlocked --rpc-url "$RPC" > /dev/null
  cast send "$VAULT" 'deposit(uint256,address)' 2000000000000 "$LP" --from "$LP" --unlocked --rpc-url "$RPC" > /dev/null || echo "     (the vault took no deposit; the implied rate will be Morpho's average)"
  cast send "$VAULT" 'rebalance()' --from "$LP" --unlocked --rpc-url "$RPC" > /dev/null || true
fi

echo "4/6  the engine on :$ENGINE_PORT (keepers send from account 2, unlocked on the fork)"
mkdir -p "$ROOT/engine/data"
# the rate history starts from the main database's copy when there is one, so it only has to catch up
if [ ! -f "$ROOT/engine/data/local.sqlite" ] && [ -f "$HOME/Annum/engine/data/annum.sqlite" ]; then cp -c "$HOME/Annum/engine/data/annum.sqlite" "$ROOT/engine/data/local.sqlite" 2>/dev/null || cp "$HOME/Annum/engine/data/annum.sqlite" "$ROOT/engine/data/local.sqlite"; fi
(cd "$ROOT/engine" && PORT=$ENGINE_PORT ANNUM_HOST=127.0.0.1 ANNUM_ADDRESSES_FILE="$ENV_FILE" ANNUM_RPC_URL="$RPC" ANNUM_RPC_ONLY=1 ANNUM_RPC_SPACING_MS=5 \
  ANNUM_KEEPER_ACCOUNT=$KEEPER ANNUM_DB_PATH="$ROOT/engine/data/local.sqlite" ANNUM_VERSION=local exec nice -n 10 npx tsx src/main.ts) > "$LOGS/engine.log" 2>&1 &
pids+=($!)
up "http://127.0.0.1:$ENGINE_PORT/healthz"
echo "     the series keeper creates every series that is due; waiting for the first"
for _ in $(seq 1 180); do
  n=$(curl -s "http://127.0.0.1:$ENGINE_PORT/api/series" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).series.length)}catch{console.log(0)}})')
  [ "$n" -gt 0 ] && break; sleep 2
done
echo "     $n series so far"

echo "5/6  the site on :$SITE_PORT (production build, reading the local engine and the fork)"
(cd "$ROOT/web" && ENGINE_URL="http://127.0.0.1:$ENGINE_PORT" NEXT_PUBLIC_RPC_URL="$RPC" NEXT_TELEMETRY_DISABLED=1 BUILD_CPUS=2 nice -n 10 npx next build > "$LOGS/web-build.log" 2>&1) || { echo "the site did not build: $LOGS/web-build.log"; exit 1; }
(cd "$ROOT/web" && ENGINE_URL="http://127.0.0.1:$ENGINE_PORT" NEXT_TELEMETRY_DISABLED=1 exec nice -n 10 npx next start -H 127.0.0.1 -p "$SITE_PORT") > "$LOGS/web.log" 2>&1 &
pids+=($!)
up "http://127.0.0.1:$SITE_PORT/split"

echo "6/6  ready"
echo "     site    http://127.0.0.1:$SITE_PORT/split   (and /portfolio, /roadmap)"
echo "     engine  http://127.0.0.1:$ENGINE_PORT/api/series"
echo "     node    $RPC (chain 4663, a fork)"
echo "     wallet  $ROOT/scripts/phase1-wallet.js signs as $VISITOR"
echo "     walk    scripts/phase1-local.sh walk     logs in $LOGS"
wait
