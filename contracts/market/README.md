# market — TOKEN (ERC-20) and HOOK (Uniswap v4)

Self-contained Foundry project for task B2. `docs/SPEC.md` is the source of truth; deviations and findings are
in `SPEC_ISSUES.txt`. Nothing here deploys anything or needs a key.

| File | What |
|---|---|
| `src/Token.sol` | ERC-20 + EIP-2612. No genesis supply. Mint: the collection (NFT burns) and the hook once (`launchMint`, at pool opening). Anyone burns their own balance |
| `src/Hook.sol` | v4 hook + treasury: launch reserve, `openPool()`, trading gate, ETH-side fee with launch decay, project share, buyback-and-burn with per-block limits, permanent liquidity |
| `src/testnet/TestnetHook.sol` | **Testnets only.** Subclass with a fixed sweeper; constructor reverts on chain id 1 |
| `src/utils/HookMiner.sol`, `script/MineSalt.s.sol` | CREATE2 salt search for the hook address |
| `test/utils/MarketSuite.sol` | The behaviour suite; runs in both layers |
| `test/local/` | Layer 1: fresh PoolManager from v4-core; invariant tests |
| `test/fork/` | Layer 2: the real mainnet PoolManager |

## Dependencies

| Library | Version | Note |
|---|---|---|
| Uniswap v4-core | tag `v4.0.0` | The fork test `test_fork_localPoolManagerIsTheDeployedCode` shows the PoolManager built from it is byte-identical to the mainnet deployment |
| Uniswap v4-periphery | commit `ea2bf2e1` (npm 1.0.1; the repo has no tags) | only `LiquidityAmounts.sol` |
| OpenZeppelin Contracts | tag `v5.1.0` | ERC20, ERC20Permit, Math |
| forge-std | as installed by `forge init` | |

Compiler settings are those of v4-core (solc 0.8.26, cancun, via-IR, 44 444 444 optimizer runs).
PoolManager on Ethereum mainnet: `0x000000000004444c5dc75cB358380D2e3dE08A90`
(source: https://docs.uniswap.org/contracts/v4/deployments, section "Ethereum: 1", read 2026-12-11).

## Hook address and salt mining

A v4 hook's permissions are the low 14 bits of its address. This hook needs exactly `0x2ACC`
(beforeInitialize, beforeAddLiquidity, beforeRemoveLiquidity, beforeSwap, afterSwap, beforeSwapReturnsDelta,
afterSwapReturnsDelta); its constructor reverts `BadDeployment` otherwise.

The hook is deployed through the canonical CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C`
(calldata = `salt ++ initCode`). `HookMiner.find(deployer, 0x2ACC, keccak256(initCode), 0)` tries salts
0, 1, 2, … and returns the first whose address `keccak256(0xff ++ deployer ++ salt ++ keccak256(initCode))`
has those bits (about 16 000 tries, deterministic). The init code contains the constructor arguments, so the
salt must be mined again whenever an argument (or the compiler output) changes.

```
# Hook (the mainnet contract)
forge script script/MineSalt.s.sol \
  --sig "run(address,address,address,address,address)" \
  <poolManager> <predictedToken> <predictedCollection> <weth> <project>
# TestnetHook (one more constructor argument, so a different init code and salt)
forge script script/MineSalt.s.sol \
  --sig "runTestnet(address,address,address,address,address,address)" \
  <poolManager> <predictedToken> <predictedCollection> <weth> <project> <sweeper>
```

prints the hook address, the salt and the init-code hash (`runHash(bytes32)` searches for a given init-code
hash). The deployment itself is done by `contracts/integration`, which mines the salt on the init code it
sends. `predictedToken` / `predictedCollection` are the
CREATE addresses the deployer account will produce afterwards (SPEC 2.2 step 2). The tests do exactly this in
`MarketFixture._deploy`.

## Buyback cap

There is no cap parameter. The per-block cap is 1/125 (`CAP_DIVISOR`) of the pool's ETH depth at the
block-start price: `capNow() = launchLiquidity() * 2^96 / blockStartSqrt / 125`, at least 1 wei once the pool
exists, 0 before. The liquidity is the hook's own position and never changes; the price is the one recorded
before the block's first trade, so nothing inside a transaction or a block can move the cap (SPEC 15.6).
The 1 % price limit is unchanged. Names: the token is deployed as `PQuantum` / `PQ`.

## Tests

```
forge build
forge test --no-match-contract Fork                                   # layer 1 (local) + invariants
MAINNET_RPC_URL=https://ethereum-rpc.publicnode.com \
  forge test --match-contract Fork                                    # layer 2 (mainnet fork)
forge test --match-test "test_gas_" -vv --isolate                     # gas table
```

Without `MAINNET_RPC_URL` the fork contract is skipped. Any public endpoint works; `MAINNET_FORK_BLOCK` pins
a block if the endpoint serves history. Fuzz tests run 1 000 times; invariants 256 runs × 128 calls.

## Gas (whole router call, each call its own transaction, `--isolate`, local layer)

| Call | Gas |
|---|---|
| sell exact TOKEN in, first trade of the block, buyback spends the cap | 250 277 |
| buy exact ETH in, first trade of the block, buyback to the price limit | 192 373 |
| sell exact TOKEN in, no buyback | 114 025 |
| sell exact ETH out, no buyback | 114 870 |
| buy exact TOKEN out, no buyback | 121 352 |
| buy exact ETH in, no buyback | 114 893 |
| `buyback()` | 119 563 |
| `openPool()` (direct call, collection double; `test_gas_openPool`) | 391 124 |

(SPEC v1.2: the lazy opening inside `receive()` and `OPEN_GAS_FLOOR` are removed; `receive()` is accounting
only and the pool is opened by `openPool()` alone. No constant of the hook is an amount of gas.)

Excludes the 21 000 intrinsic gas; includes the test router's unlock, settlement and refund. The "with
buyback" rows also carry the first-touch-of-block bookkeeping; a buyback adds roughly 80–135k gas.
