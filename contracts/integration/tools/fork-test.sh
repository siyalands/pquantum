#!/bin/sh
# Runs the fork layers of the integration tests through a local anvil fork, so that forge's many small state
# reads are answered locally and only the real chain state (PoolManager, WETH, ...) is fetched, once, from the
# public endpoint. Starts anvil, runs the tests, stops anvil again (also on failure).
#
#   tools/fork-test.sh mainnet [forge test arguments...]
#   tools/fork-test.sh sepolia [forge test arguments...]
#
# UPSTREAM_RPC_URL overrides the public endpoint (reads only; nothing is ever sent).
set -eu
cd "$(dirname "$0")/.."
layer="$1"; shift
case "$layer" in
  mainnet) upstream="${UPSTREAM_RPC_URL:-https://ethereum-rpc.publicnode.com}"; port=8611; var=MAINNET_RPC_URL; contract=MainnetForkTest ;;
  sepolia) upstream="${UPSTREAM_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}"; port=8612; var=SEPOLIA_RPC_URL; contract=SepoliaForkTest ;;
  *) echo "usage: $0 mainnet|sepolia [forge test arguments]" >&2; exit 2 ;;
esac
# a few blocks behind the head: load-balanced public endpoints do not all know the newest block yet
block="${FORK_BLOCK:-$(( $(cast block-number --rpc-url "$upstream") - 4 ))}"
anvil --fork-url "$upstream" --fork-block-number "$block" --port "$port" --hardfork osaka --no-rate-limit --silent &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT INT TERM
i=0
until cast block-number --rpc-url "http://127.0.0.1:$port" >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -gt 100 ] && { echo "anvil did not start" >&2; exit 1; }
  sleep 0.2
done
echo "fork of $layer at block $(cast block-number --rpc-url "http://127.0.0.1:$port")"
env "$var=http://127.0.0.1:$port" forge test --match-contract "$contract" "$@"
