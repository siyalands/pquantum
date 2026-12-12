# SPEC — PQuantum

Single source of truth for the contracts, the browser miner and the site. The project is **PQuantum**
(pquantum.xyz). The names are final (section 3.4): the ERC-721 is `PQuantum`, symbol `PQUANTUM`; the ERC-20
is `PQuantum`, symbol `PQ`. In the text below the words `COLLECTION` and `TOKEN` remain as shorthand for
these two contracts (and "TOKEN" as the unit of the ERC-20, i.e. PQ).

Status: **v1.2, 2026-12-12.** v1.2 implements the owner's fix package after the two security reviews
(`docs/AUDIT_CORE.txt`, `docs/AUDIT_MARKET.txt`); the changelog is directly below. v1.1 (2026-12-11) is
described in the rest of this paragraph and remains the base. v1 (draft 1 of the same day) was implemented independently in
`contracts/core` (collection), `contracts/market` (token and hook) and `miner/`; each implementer logged
where v1 was ambiguous, wrong or overridden. v1.1 reconciles those logs (44 items) and the owner's decisions
made after v1 (launch reserve instead of deployer ETH and genesis supply; `LAUNCH_PRICE`; 60 s launch fee
decay; testnets first with sweepable variants; art direction "Stipple"). `docs/SPEC_CHANGES.txt` lists
every item with its ruling, the code each project still has to change, the interface comparison of the two
contract projects, and three decisions that needed the owner (OD-a, OD-b, OD-c); all three and the names
are now decided and final (section 26) and implemented in both contract projects. Where v1.1 and the code
disagree, `SPEC_CHANGES.txt` says which one moves; where this file and an older document disagree, this
file wins. Section 24 lists every deviation.

**Changelog v1.1 → v1.2** (all implemented and tested in the three contract projects; nothing deployed):

| # | Finding | Change | Sections |
|---|---|---|---|
| 1 | market M-1 | The lazy pool opening is **removed**. The hook's `receive()` is accounting only and makes no external call; the pool is opened only by the permissionless `openPool()`. `OPEN_GAS_FLOOR` and `Hook.OPEN_GAS_FLOOR()` no longer exist. ETH that arrives after the gate and before `openPool()` is treated exactly like ETH before the gate (25 % project share, 75 % launch reserve); the opening takes the whole reserve. No constant in any contract depends on a gas amount any more | 3.3, 8.2, 11.4, 15.2, 15.3, 17.3, 17.5, 18, 20, A27 |
| 2 | core L-1 | A token revealed through the fallback path renders the base value of every trait slot (Slate tier, no upside); the renderer and the JS reference changed together, 864 vectors | 13.5, 16.2, 16.6 |
| 3 | core L-2 | `approve`, `transferFrom` and both `safeTransferFrom` revert `WrongPayment` when called with ETH | 11.5, 17.1 |
| 4 | core L-3 | Rent that cannot be delivered to the owner is credited instead of reverting the call: `owed`, `totalOwed`, `withdrawOwed`, `withdrawOwedTo`, events `RentDeferred`, `OwedWithdrawn`; the invariant counts the credits | 11.3, 11.5, 11.6, 12, 17.1 |
| 5 | market L-2, L-3, I-6 | Deploy script: `MINT_START` required on chain id 1; a post-broadcast verification against chain state (`verify()`); the CREATE2 front-run failure mode documented | 27.3, 27.4, 27.5 |
| 6 | core M-1, market L-1, market L-4 | Accepted by the owner, documented with the reviewers' numbers | 22.1 |
| 7 | owner decision | No minimum lead time for `MINT_START`. The earlier wording ("at least 24 h after the contracts and the miner are public", and the deploy script's warning) is withdrawn: the owner chooses `MINT_START` and announces it together with the addresses. The deploy script requires it explicitly on chain id 1 and requires it to lie in the future, nothing more. No contract changed | 26.2, 27.3 |

Built from the original project plan and notes on the reference project's deployed rules (neither is kept
in the repository), the A5 simulation report, `miner/BENCHMARK.md`, `curves/`
and the owner's decisions (curve per lock, one difficulty controller, no owner, delayed seed, reference
economy on mainnet, renderer interface only, and the five above).

**How to read it.** "MUST", "MUST NOT", "MAY" are normative. Pseudocode is normative for results (accept or
reject, stored values, amounts to the wei, emitted values), not for how the code is organised. Everything
marked *non-normative* is guidance. All integers are unsigned 256-bit unless a width is given; `/` on integers
is floor division; `ceil(a / b) = (a + b − 1) / b`.

**What was executed while writing this** (so the reader knows which statements are tested and which are
argued):

| Item | Where | Result |
|---|---|---|
| Python reference of sections 5–8 and 13 | `sim/lock_reference.py` | self-test passes; 9 accepted, 9 order-only, 20 rejected vectors in `sim/results/lock_vectors.json` |
| Solidity prototype of the lock check | `docs/seed/LockVerifier.sol` (+ `docs/seed/gen_vectors_test.py`) | all 38 vectors agree with the Python reference; gas in section 20 |
| The project's own miner on per-lock curves | `miner/src` (wasm engine, unchanged) | solved the 54-bit and 64-bit reference locks (1.1 s, 1.7 s, 56 s on 8 threads); solutions verified by both references |
| Controller simulation | `sim/controller_validation.py`, `sim/results/v1…v5` | section 21 |
| Order-search cost | `sim/lock_reference.py stats`, `sim/results/v6_order_search.md` | section 18 |
| Rent ledger and reference examples | `sim/rent_reference.py`, `sim/results/v7_rent.md`, `economy_vectors.json` | invariant holds; reference examples reproduce to the wei |
| Collection implementation | `contracts/core` | v1.2: 249 tests green, including the reviewers' PoCs as regression tests; gas in section 20.1 |
| Token and hook implementation | `contracts/market` | v1.2: 106 local and 104 mainnet-fork tests green; gas in section 20.3 |
| Renderer ("Terminal" art) | `contracts/core/src/Renderer.sol`, reference `art/terminal/generator.js` | `tokenURI` byte-identical to the JS reference on 864 vectors (the 733 non-fallback vectors of v1.1 unchanged to the byte); 22 tests; size and gas in sections 16.6 and 20.4 |
| The real contracts together | `contracts/integration` | v1.2: 71 local tests (two variants, 8 of them invariants), 30 on a mainnet fork, 30 on a Sepolia fork, all green; `docs/INTEGRATION_REPORT.txt` has the current counts and gas |
| TOKEN outstanding at the opening (v1.1) | `sim/pregate_burn.py`, `sim/results/v8_pregate_burn.md` | section 21.6 |
| Buyback queue and cap (v1.1) | `sim/buyback_queue.py`, `sim/results/v9_buyback_queue.md` | section 21.7 |

For v1.1 the two simulations above were run and the source of both contract projects was read; the
contract and miner test suites were **not** re-run, and no code outside `docs/` and `sim/` was changed.
Nothing was deployed, signed or sent anywhere.

**Integration pass (after v1.1).** The owner's decisions were implemented and the real contracts of both
projects were deployed together and tested end to end (`contracts/integration`: local chain, mainnet fork
and Sepolia fork, with real miner-solved locks for all 1,016 mints to the gate). What changed in the code,
the test counts, the measured gas and every disagreement found are in `docs/INTEGRATION_REPORT.txt`. The
sections touched by that pass are 3.3, 3.4, 14, 15.6, 17.3, 20.3, 26, 27 and 28; nothing was deployed or
sent to any public network.

---

## 1. Glossary

| Term | Meaning |
|---|---|
| Level, bits (`b`) | Size of a lock: the bit length of the field prime `p_b`. Whole numbers 40…256. Expected work to break a lock is about `0.886·2^(b/2)` group operations, so +2 bits doubles the work |
| Prime table | One fixed prime `p_b` per level, `p_b ≡ 3 (mod 4)`, taken from `curves/table.json` |
| Lock | A discrete-log instance derived from `(chain id, collection address, miner address, level, serial, counter)`: a curve `E: y² = x³ − 3x + b` over `F_p`, a base point `G` and a lock point `P` |
| Serial | A number the miner chooses to tell its own locks apart. Each `(miner, serial)` can be minted once |
| Counter | A number the miner searches so that the derived curve has prime order |
| Order (`n`) | Number of points of `E(F_p)`. A lock is valid only if `n` is prime |
| Solution (`k`) | The integer `0 < k < n` with `k·G = P` |
| Root | `keccak256` of the six lock inputs; everything else about the lock is derived from it |
| Commit | `keccak256(TAG_COMMIT, root, k)`, stored at mint; the seed is derived from it later |
| Controller level (`L`) | Difficulty state in units of 1/240 bit. A lock of `b` bits is accepted iff `240·b ≥ L` |
| Required bits | `ceil(L / 240)` |
| Epoch (`e`) | Token ids are grouped in epochs of 8, 16, 32, … tokens. Sets the price, the floor and the burn reward |
| Floor | Minimum level in an epoch: `START_BITS + 2·e` bits |
| Rent | 70 % of every mint payment from epoch ≥ 1, owed to the living tokens of earlier epochs |
| Eligible / joined | An epoch's tokens start earning at the first mint of the next epoch; the epoch has then "joined" |
| Live eligible (`liveEligible`) | Number of unburned tokens in joined epochs |
| Dead | A burned token of a joined epoch (or burned before its epoch joined) |
| Hook | Our Uniswap v4 hook contract; also the treasury that receives mint ETH, fees and royalties, opens the pool (when anyone calls `openPool()`), and buys and burns TOKEN |
| Launch reserve | Before the pool opening (that is, until `openPool()` has run, also after the gate is reached): the 75 % part of all ETH the hook has received. Becomes the pool's permanent liquidity |
| Opening | The `openPool()` transaction: the pool is created from the launch reserve and trading starts. Possible once 1016 tokens are minted (the gate) |
| Queue | After the opening: ETH held by the hook waiting to be spent on buyback |
| Reveal | Fixing a token's seed from its commit and the hash of the block after its mint block |
| Seed | 32 bytes that determine a token's traits and its readout; input to the renderer (section 16) |

---

## 2. Contracts and deployment

### 2.1 Contracts

| Contract | Responsibility | Privileged roles |
|---|---|---|
| `Primes` | Data only: the prime table as contract code (section 4.3) | none |
| `Collection` | ERC-721. Lock verification, difficulty controller, epochs and price, payment split, rent accounting, burn (mints TOKEN), seed reveal, ERC-2981 | none |
| `Token` | ERC-20 with EIP-2612 permit. No supply at deployment; minted by `Collection` on burns and once by `Hook` at the pool opening; anyone may burn their own balance | none |
| `Hook` | Uniswap v4 hook for the single ETH/TOKEN pool: launch reserve, pool opening, trading gate, trade fee, launch fee decay, liquidity lock; treasury: project share, buyback-and-burn | none |
| `Renderer` | Builds `tokenURI` and `contractURI` on-chain: the "Terminal" art (section 16). Stateless; reads the field primes from `Primes` | none |

No contract has an owner, admin, pauser, proxy, upgrade path, parameter setter, minter list or withdrawal
function other than those specified here. Every address and number is a compile-time constant or a
constructor-set `immutable`. The project's share of hook income is paid to the immutable `PROJECT` address by
a function anyone can call. The deployer sends no ETH and receives no TOKEN.

This holds for the mainnet contracts. Testnet deployments use two subclasses, `TestnetCollection` and
`TestnetHook`, which add a sweep for one fixed address and cannot be deployed on chain id 1 (section 28).

Implementation notes that are part of the rule set: both contracts use a transient-storage (EIP-1153)
reentrancy flag, so they need the Cancun EVM or later; the collection is built on Solady's ERC-721 and
ERC-2981, the token on OpenZeppelin's ERC-20 and ERC-20 Permit.

### 2.2 Deployment

The contracts reference each other through immutables, so addresses are predicted before deployment:
`Primes` and `Renderer` first, then `Hook` through the canonical CREATE2 deployer with a mined salt and the
predicted `Token` and `Collection` addresses, then `Token`, then `Collection`; each later constructor
cross-checks the earlier contracts and reverts `BadDeployment` on any mismatch. There is no step after the
last deployment: nobody sends ETH, nothing is launched by hand. Section 27 is the full procedure (order,
salt mining, constructor arguments, verification checklist); section 28 covers testnets.

Minting opens by itself at `MINT_START`. The pool opens when token 1016 exists (section 15.3).

---

## 3. Constants

"Source" says where the value comes from; "Sure?" is the author's confidence that the value is right for an
immutable deployment. Values marked **check** must be confirmed by the owner (section 26).

### 3.1 Mining

| Name | Value | Unit | Source | Sure? |
|---|---|---|---|---|
| `MIN_BITS`, `MAX_BITS` | 40, 256 | bits | size of the prime table | yes |
| `START_BITS` (immutable) | 54 | bits | benchmark: one browser core ≈ 8–11 s; section 21.3 | **check** — measured on one machine |
| `LAUNCH_BITS` (immutable) | 86 (`START_BITS + 32`) | bits | simulation V2, section 21.4 | **check** — depends on the launch crowd |
| `MINT_START` (immutable) | deployment parameter | unix s | owner | **check** |
| `LEVEL_UNIT` | 240 | units per bit | makes both steps integers | yes |
| `MINT_STEP` | 60 | units (0.25 bit) per mint | owner decision 2; A5 "ASERT k = 8" | fairly (k = 4…16 all work) |
| `DECAY_PER_SECOND` | 1 | unit per second (0.25 bit per 60 s) | owner decision 2 | yes — this *is* the 60 s target |
| `FLOOR_STEP_BITS` | 2 | bits per epoch | plan | yes |
| `IDLE_GRACE` | 3600 | s | plan ("60 minutes") | fairly |
| `RELIEF_MAX` | 480 | units (2 bits = one epoch) | plan | fairly |
| `MR_ROUNDS` | 16 | Miller–Rabin rounds | section 6.3 | yes (generous) |
| `EMBED_MAX` | 32 | largest embedding degree rejected | section 6.4 | yes |
| `REVEAL_PER_MINT`, `REVEAL_SCAN` | 2, 8 | reveals / cursor steps per mint | section 13.4 | fairly |
| `BLOCKHASH_WINDOW` | 256 | blocks | EVM | yes |
| `HISTORY_WINDOW` | 8191 | blocks | EIP-2935 | yes (read from the EIP on 2026-12-11) |
| `HISTORY_ADDRESS` | `0x0000F90827F1C53a10cb7A02335B175320002935` | | EIP-2935 | yes |
| `PRIMES_CODEHASH` | `0xe0f16b1a85d22e366bfff0b46e3cc30e42e723c7a54ce761c67ee3b2b6240ef3` | keccak256 of `0x00 ‖ primes.bin` | section 4.3 | yes, if `curves/table.json` is unchanged |

### 3.2 Economy (collection and token)

| Name | Value | Unit | Source | Sure? |
|---|---|---|---|---|
| `EPOCH0` | 8 | tokens in epoch 0 | reference, on-chain | yes |
| `PRICE_EPOCH0` | 0.000069 ETH = 69·10¹² | wei | reference, on-chain | yes |
| `PRICE_STEP` | 0.00002 ETH = 20·10¹² | wei per earlier-epoch token | reference | yes |
| `RENT_STEP` | 0.000014 ETH = 14·10¹² | wei (70 %) | reference | yes |
| `HOOK_STEP` | 0.000006 ETH = 6·10¹² | wei (30 %) | reference | yes |
| `DEAD_TO_HOOK_BPS` | 3000 | bps of a dead token's rent share | reference | yes |
| `ACC_SCALE` | 10¹⁸ | accumulator scale | reference | yes |
| `BURN_BASE` | 1000·10¹⁸ | TOKEN base units | reference | yes |
| `BURN_DELAY` | 600 | s | reference | yes |
| `ROYALTY_BPS` | 500 | bps, receiver = hook | reference (live value; fixed here) | yes |
| TOKEN decimals | 18 | | reference | yes |

### 3.3 Hook

| Name | Value | Unit | Source | Sure? |
|---|---|---|---|---|
| `TRADING_OPENS_AT` | 1016 | tokens minted (end of epoch 6); from here `openPool()` works | reference; owner | final |
| `LAUNCH_PRICE` | 0.000005 ETH = 5·10¹² | wei per whole TOKEN (10¹⁸ base units) at the opening | owner (the reference pool's 5 ETH : 1 000 000 TOKEN) | final |
| `FEE_BPS` | 500 | bps of the ETH side | reference, live value (launched at 250, raised by its owner) | **check** — can never be changed |
| `DECAY_START_BPS` | 5000 | bps | reference | fairly |
| `DECAY_WINDOW` | 60 | s from the opening | owner (the reference used 600) | final |
| `SHIFT_BPS` | 100 | bps of price per block (buyback) | reference, live value | **check** |
| `SHIFT_Q96` | 78834968213693974763009544974 | `floor(2⁹⁶·sqrt(10000 / 10100))` | derived from `SHIFT_BPS` | yes |
| `CAP_DIVISOR` | 125 | the per-block buyback cap is 1/125 (0.8 %) of the pool's ETH depth at the block-start price: `capNow` of section 15.6. A constant ratio; no constructor argument, no setter | owner decision OD-b (C); the reference's own ratio 0.04 ETH : 5 ETH | final |
| `PROJECT_BPS` | 2500 | bps of every hook inflow, before and after the opening | reference, live value (launched at 3000); owner | final |
| `PROJECT` (immutable) | deployment parameter | address | owner | **check** |
| `INIT_SQRT_PRICE_X96` (immutable) | `floor(sqrt(floor(10¹⁸·2¹⁹² / LAUNCH_PRICE)))` = `0x1bf36ae31d6e461e24ca4ec9691` | Q64.96 | derived; the reference pool's value | yes |
| Pool key | `currency0 = address(0)` (ETH), `currency1 = TOKEN`, `fee = 0`, `tickSpacing = 60`, `hooks = Hook` | | reference | yes |
| `TICK_LOWER`, `TICK_UPPER` | −887220, 887220 | ticks (full range) | reference | yes |
| Hook flags | `0x2ACC` | low 14 address bits | reference; section 15.1 | yes |
| `POOL_MANAGER` (immutable) | `0x000000000004444c5dc75cB358380D2e3dE08A90` | Uniswap v4, Ethereum mainnet | Uniswap deployments page, read 2026-12-11 | verify again at deployment |
| `WETH` (immutable) | `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2` | WETH9, mainnet | well known; `unwrapRoyalties()` ran against it on the fork | verify again at deployment |

There is no `LAUNCH_ETH` and no `GENESIS_SUPPLY`: the pool is funded by the launch reserve and `T =
reserve / LAUNCH_PRICE` freshly minted TOKEN (section 15.3). There is no `CAP_PER_BLOCK` either: the cap is
computed (section 15.6). There is no `OPEN_GAS_FLOOR` either (removed in v1.2 with the lazy opening): no
constant of `Hook`, `Token` or `Collection` is an amount of gas, and no branch in them compares `gasleft()`.

### 3.4 Names (final, owner decision)

| What | Value |
|---|---|
| Project | PQuantum |
| Domain | pquantum.xyz |
| ERC-20 `name()` / `symbol()` | `PQuantum` / `PQ` |
| ERC-721 `name()` / `symbol()` | `PQuantum` / `PQUANTUM` |
| EIP-712 domain of the ERC-20 (`permit`) | name `PQuantum`, version `1`, the chain id, the token address |

The names are constructor arguments of `Token` and `Collection`; neither contract hard-codes them. The only
hashed value a name feeds is the EIP-712 domain separator of the token, which also contains the chain id and
the token's address and therefore differs per deployment anyway. No lock tag, lock vector, commit or seed
depends on a name (the domain tags of section 4.2 are the fixed strings `lock.v1.*`), so the lock vectors of
section 19 and the miner are unaffected by the naming.

Chain: Ethereum mainnet, chain id 1, 12 s slots; before it, Sepolia with the testnet variants (sections 27,
28). The fork in force must include EIP-1153 (Cancun), EIP-2935 (Pectra) and price `MODEXP` per EIP-7883
(Fusaka); all are live on both chains.

---

## 4. Encodings, tags and the prime table

### 4.1 Hashing

`H(w₁, …, w_m)` means `keccak256(abi.encode(w₁, …, w_m))` where every `w_i` is a static 32-byte word:
`uint256` big-endian, `bytes32` as is, `address` left-padded with zeros. There is no packed encoding
anywhere in this specification. `U(x)` reads a `bytes32` as a big-endian `uint256`.

### 4.2 Domain tags

Each tag is the `keccak256` of the ASCII string shown.

| Tag | String | Value |
|---|---|---|
| `TAG_ROOT` | `lock.v1.root` | `0xefc0f600acc9d513bdf923e6b1e0c4cb13579ae86af9f7aa5ba260d63fe59524` |
| `TAG_B` | `lock.v1.b` | `0x2afb578aa58e842f39182006978157523814d3d81f7d9e4dd4c84626474ef797` |
| `TAG_G` | `lock.v1.g` | `0x3f43ffb41f2761e6dda01ed2046a291daaceada8069047c1c1e49990e6fcb697` |
| `TAG_P` | `lock.v1.p` | `0xbbe0c862bfffba351d89ba9d57ae9f80cbab8c8d181f11946bf4066ebf43a24a` |
| `TAG_MR` | `lock.v1.mr` | `0x8a786924fc7c23500ae0f243f4c390500556c26df1011d965892ee91c46e6eb2` |
| `TAG_COMMIT` | `lock.v1.commit` | `0x13282683fae17f331d2b3b0aff26f225b1762b7ba3164fc571a2b2272024bdb8` |
| `TAG_SEED` | `lock.v1.seed` | `0x9f77be7c6a6e2d57784a184a9c27f2a8126bb81bc38863219e9c79763018e2b7` |
| `TAG_SEED_FALLBACK` | `lock.v1.seed.fallback` | `0xf169178ba5021616f247017e15e5d22776920e7e61579bb923374ead385bf6fc` |

### 4.3 Prime table

Of the 217 fixed curves in `curves/table.json` only the primes survive: `p_b` for `b = 40…256` is that
file's `p` for `bits = b`. Their derivation ("nothing up my sleeve", SHA-256 of a fixed string, first prime
with the top bit and the two low bits forced) is unchanged and documented in `curves/README.md`. The fields
`a`, `b`, `Gx`, `Gy`, `n` of the table and `curves/table.bin` are no longer used by any component (`table.bin`
is kept only because `curves/verify.py` checks it against the table).

`primes.bin` = the 217 primes, each as 32 bytes big-endian, in order of `b` (6944 bytes; SHA-256
`bd363412b82711929f25d48947525ea5ed802c179c09defebedf507efe384954`). The `Primes` contract's runtime code is
`0x00 ‖ primes.bin` (6945 bytes); its code hash is `PRIMES_CODEHASH`. `p_b` is read with
`extcodecopy(PRIMES, mem, 1 + 32·(b − 40), 32)`.

`primes.bin` is written by `contracts/core/tools/gen_primes.py` from `curves/table.json` (it checks the
SHA-256 above) to `contracts/core/data/primes.bin`; a contract test checks length, order, exact bit length,
`p ≡ 3 mod 4`, primality, the order bound and `PRIMES_CODEHASH`. (v1 asked for this in `curves/generate.py`
and `curves/verify.py`; either place is acceptable, the hash is the rule.) Facts used later and checked for
the committed table: every `p_b` has exactly `b` bits; `p_b ≡ 3 (mod 4)`; `p_b + 1 + 2·sqrt(p_b) < 2^b` for
every `b` (so an order never needs more bits than its level, and never overflows 256 bits).

---

## 5. Lock derivation

Inputs: `chainId` (`block.chainid`), `collection` (`address(this)`), `miner` (`msg.sender` of `mint`),
`level`, `serial`, `counter`. Let `p = p_level`.

```
root = H(TAG_ROOT, chainId, collection, miner, level, serial, counter)

b    = U(H(TAG_B, root)) mod p
       the lock is invalid (BadCurve) if b == 0 or b == 2 or b == p − 2

curve E:  y² = x³ + a·x + b  over F_p,  a = p − 3

hashToCurve(tag):
    x = U(H(tag, root)) mod p
    loop:
        rhs = (x³ + a·x + b) mod p
        y   = rhs^((p + 1) / 4) mod p
        if y² mod p == rhs: return (x, y)
        x = (x + 1) mod p

G = hashToCurve(TAG_G)
P = hashToCurve(TAG_P)
```

Notes.

- `y` is exactly the value the modular exponentiation returns; there is no sign normalisation. `rhs = 0`
  gives the point `(x, 0)`, which is returned (it then fails the order check).
- `b ∈ {2, p − 2}` are the two singular curves for `a = −3` (`4a³ + 27b² = 27(b² − 4)`); `b = 0` is
  excluded for tidiness (that curve is supersingular and would fail the order checks anyway).
- The reduction `mod p` of a 256-bit hash is biased for the very largest levels. Nothing here is secret, so
  it does not matter.
- Each loop iteration succeeds with probability about 1/2; the contract runs one `MODEXP` call per
  iteration. Measured on the vectors: 0–7 increments.

### 5.1 Why `a = −3` is kept and only `b` varies

A precomputed distinguished-point table speeds up discrete logs in one group only. Two curves
`y² = x³ + ax + b` and `y² = x³ + a'x + b'` over `F_p` are isomorphic iff `a' = u⁴a`, `b' = u⁶b` for some
`u ≠ 0`. With `a = a' = −3` this forces `u⁴ = 1`; for `p ≡ 3 (mod 4)` that means `u = ±1`, hence `b' = b`.
So **every value of `b` gives a different group, not isomorphic to any other**, and varying `b` alone gives
about `p` distinct curves per level. A table built for one lock is useless for any other lock. Keeping
`a = −3` costs nothing in security (it is the shape of the NIST curves) and saves two multiplications per
doubling on-chain.

The only known way to move a discrete log between non-isomorphic curves is an isogeny, which exists only
between curves of equal order. A given order is hit by a random curve with probability about
`1 / (4·sqrt(p))`, and each trial costs a point count, so collecting locks that share a table costs more
than solving them. `a = −3, b ≠ 0` also excludes the two curve families with extra automorphisms (`j = 0`,
`j = 1728`), so no lock has a rho speed-up beyond the usual negation map.

---

## 6. Order proof

The miner submits `n`. The contract accepts the curve only if **all** of the following hold; any failure is
`BadOrder`.

```
6.1  n is odd, and n ≠ p                                   (n = p: anomalous curve, Smart's attack)

6.2  Hasse:  let t = |n − (p + 1)|, u = t >> 1, r = t & 1
             require u < 2^128 and u·(u + r) < p            (equivalent to t² ≤ 4p; no overflow for p < 2^256)

6.3  n is prime by Miller–Rabin with MR_ROUNDS bases derived from n itself (below)

6.4  embedding degree:  x = 1;  repeat EMBED_MAX times: x = x·(p mod n) mod n; require x ≠ 1
             (p^i ≢ 1 mod n for i = 1…32; supersingular curves, n = p + 1, are even and already fail 6.1)

6.5  n·G = O   for the G of section 5 (G is an affine point, so G ≠ O)
```

Miller–Rabin, exactly:

```
isPrime(n):                              // called only with n odd; n ≥ 2^38 by 6.2 for every level
    write n − 1 = d·2^s with d odd
    for i = 0 … MR_ROUNDS − 1:
        a = 2 + (U(H(TAG_MR, n, i)) mod (n − 3))          // 2 ≤ a ≤ n − 2
        x = a^d mod n
        if x == 1 or x == n − 1: continue
        repeat s − 1 times:
            x = x² mod n
            if x == n − 1: continue with the next i
        return false
    return true
```

The public view `isPrime(n)` is total: it returns true for 2 and 3, false for every other `n < 5` and for
every even `n`, and the algorithm above otherwise. `mint` never reaches those cases.

**Order of the checks in the contract** (normative for which error a call that is wrong in several ways
gets): section 5 (`BadCurve`), then 6.1, 6.2, 6.4, 6.3, 6.5 (cheapest first; all `BadOrder`), then section 7
(`BadSolution`). `sim/lock_reference.py` and the miner's `verifyLock()` test `0 < k < n` before 6.4 and 6.3,
so an input with a bad `n` *and* `k ≥ n` is `BadSolution` there and `BadOrder` on-chain. Accept/reject is
identical everywhere; test vectors MUST be wrong in one way only (the committed ones are).

### 6.1 What the checks prove

**Claim.** If 6.1–6.5 pass and `n` is truly prime, then `#E(F_p) = n`, the group is cyclic of prime order,
`G` generates it, and for every point `P` on the curve there is exactly one `k` in `[1, n − 1]` with
`k·G = P`.

*Proof.* `G ≠ O` and `n·G = O` with `n` prime give `ord(G) = n`, so `n` divides `#E`. By Hasse's theorem
`#E` lies in `[p + 1 − 2√p, p + 1 + 2√p]`, an interval of length `4√p`, and so does `n` (6.2). Two different
multiples of `n` differ by at least `n ≥ p + 1 − 2√p`, which exceeds `4√p` for every `p > 36`. Hence
`#E = n`. ∎

So a miner can only cheat by making the contract accept a composite `n`.

**How the bases are chosen, and why a miner cannot pick a pseudoprime.** The bases are a hash of `n`, so they
are unknown until `n` is fixed, and a different `n` gets different bases. For any composite `n` at most 1/4
of all bases pass a round, so a given composite passes with probability at most `4^−16 = 2^−32`. That bound
is for the rarest, worst composites; a typical composite fails the first round (below 2⁶⁴ only about
`2^−38` of odd numbers are strong pseudoprimes to even one fixed base). More important, the miner **does not
get to choose `n`**: 6.2 and 6.5 force `n` to be a multiple of `ord(G)` inside the Hasse interval, which
for all but a `≈ 4√p / p` fraction of curves is the true order of the hash-derived curve and nothing else.
To present a composite the miner must therefore search counters for a curve whose true order is a composite
that fools 16 hash-derived bases, paying a point count per try. Even at the `2^−32` worst-case rate that is
`2^32` point counts of `≈ 2^(b/4+1)` operations each, more than the honest solve for every level up to about
130 bits, and above that the real rate is far below the worst case. A negative vector ("the true order of a
composite-order curve") is in the test set.

For `n < 3.3·10²⁴` (levels ≤ 81) a deterministic alternative exists (the first 13 primes as bases). It was
not chosen because levels above 81 are expected in normal operation and one rule for all levels is simpler
to implement identically.

### 6.2 What is deliberately not checked

- Twist security: every point the contract uses is constructed on the curve.
- `n` having exactly `level` bits: unnecessary; the Hasse check bounds it.
- That `counter` is the smallest valid one: any counter that passes is acceptable.

---

## 7. Solution check and commit

```
require 0 < k < n                         else BadSolution
require k·G == P  (affine equality)       else BadSolution
commit = H(TAG_COMMIT, root, k)
```

`k` is unique (section 6.1), so `commit` is a function of the lock alone and cannot be chosen.

Scalar multiplication MUST behave as the group law for *all* inputs, including an accumulator that meets `G`
or `−G` (this happens on the last step of `n·G`) and points with `y = 0`. `docs/seed/LockVerifier.sol` is a
tested, non-normative implementation (Jacobian coordinates, `a = −3` doubling, left-to-right binary). An
implementation MAY use any correct method (windows, a different coordinate system).

---

## 8. `mint`

### 8.1 Calldata

```solidity
function mint(uint16 level, uint64 serial, uint64 counter, uint256 n, uint256 k)
    external payable returns (uint256 tokenId);
```

Selector `0x20895295`. Calldata is 164 bytes: the selector and five 32-byte words in that order (standard
ABI encoding; `level`, `serial`, `counter` zero-padded on the left). `msg.value` MUST equal the price
exactly. The lock is bound to `msg.sender`; there is no recipient argument. **This is intended**: it is what
makes a solution worthless to anyone who sees it (threat A4), with no commit step. Consequences: the token
goes to the account that sends the call; a relayer, forwarder or batching contract cannot mint *for* a
user, because `msg.sender` would be the relayer and the lock a different curve (`BadOrder`). A
smart-contract wallet can mint for itself — the lock must then be derived for the wallet's address and the
call must come from the wallet itself — and, since tokens are created without a receiver callback, it must
be able to handle ERC-721 tokens. An EIP-7702 account is an ordinary sender. Nothing else is submitted: `b`,
`G` and `P` are re-derived on-chain.

### 8.2 Algorithm

```
mint(level, serial, counter, n, k):                               non-reentrant
  1  require block.timestamp ≥ MINT_START                         else NotStarted
  2  require block.number ≠ lastMintBlock                         else OneMintPerBlock
  3  id = totalMinted + 1 ;  e = epochOf(id)
  4  require msg.value == priceOf(id)                             else WrongPayment
  5  require MIN_BITS ≤ level ≤ MAX_BITS                          else BadLevel
  6  cur = currentLevel(e, block.timestamp)                       (section 9)
     require 240·level ≥ cur                                      else LevelTooLow
  7  require (msg.sender, serial) not used                        else SerialUsed
     mark (msg.sender, serial) used
  8  run sections 5, 6, 7 with miner = msg.sender                 else BadCurve / BadOrder / BadSolution
  9  storedLevel = cur + MINT_STEP ; lastMintTime = block.timestamp
     lastMintBlock = block.number ; totalMinted = id
 10  split the payment (section 11.2; includes the epoch join)
 11  create token id for msg.sender (no receiver callback) with record
     { mintedAt = block.timestamp, mintBlock = block.number, level, commit, revealed = false }
 12  auto-reveal older tokens (section 13.4)
 13  send the hook its share (section 11.4)                       last external interaction; all state above is
                                                                  final and stored before it
 14  emit Mined(id, msg.sender, level, serial, counter, n, k, commit, msg.value, storedLevel)
```

Rules that follow from this.

- **Solutions never expire.** A lock solved at level `b` is accepted at any later time at which
  `240·b ≥ cur`, in any epoch, as long as its `(miner, serial)` is unused.
- **A higher level than required is accepted.** There is no reason to refuse it: the extra work is the
  miner's own loss, the controller moves by the same step, and refusing would turn every upward tick of the
  level into stale work for someone.
- **One mint per block**, by `block.number`.
- **Serials** are free-form and may be used in any order. A miner can therefore hold several solved locks on
  one address. Using serials 0, 1, 2, … keeps storage cheap (one bit per serial; 256 serials per storage
  word).
- The mint record (`mintedAt`, `mintBlock`, `level`, commit or seed) MUST stay readable after the token is
  burned. The getters return `uint64` / `uint64` / `uint16`; an implementation MAY store fewer bits as long
  as 40 bits of time, 40 bits of block number and 9 bits of level survive (the implementation packs 40 / 40
  / 14 bits and the two reveal flags into the spare bits of the ERC-721 owner slot, saving a storage slot
  per mint).
- The order of checks 1–7 is normative only in that a call failing several of them may revert with any of
  the corresponding errors; tests MUST trigger one failure at a time. Inside step 8 the order is the one of
  section 6.
- When the hook push of step 13 runs, `totalMinted()` already returns `id` and the views are callable (the
  guard blocks state-changing re-entry only). Since v1.2 the hook reads nothing during the push; the order
  is kept so that an `openPool()` in a later transaction of the same block sees the mint.
- Event order: `Mined` is emitted after the hook push, so the hook's `Funded` precedes `Mined` of the same
  transaction in the log. No mint emits `Launched` or `TradingOpened` (v1.2): those come from the
  `openPool()` transaction.

---

## 9. Difficulty controller

One controller replaces the 8-mint retarget, both streaks and the idle failsafe of the plan.

State (set in the constructor): `storedLevel = 240·LAUNCH_BITS`, `lastMintTime = MINT_START`.

```
floorUnits(e)     = 240 · min(START_BITS + FLOOR_STEP_BITS·e, MAX_BITS)

effFloor(e, idle) = max( 240·START_BITS,
                         floorUnits(e) − min(RELIEF_MAX, max(0, idle − IDLE_GRACE)) )

currentLevel(e, t):                       // e = epoch of the token about to be minted, t ≥ lastMintTime
    idle    = t − lastMintTime
    decayed = storedLevel > idle ? storedLevel − idle : 0          // DECAY_PER_SECOND = 1
    return max(effFloor(e, idle), decayed)

requiredBits(e, t) = ceil(currentLevel(e, t) / 240)

at a successful mint:  storedLevel = currentLevel(e, now) + MINT_STEP ;  lastMintTime = now
```

- **Fixed point.** The level is an integer number of 1/240 bit. A mint adds 60, a second removes 1; nothing
  is ever rounded. `storedLevel` fits in `uint32`.
- **Mapping to curve sizes.** Curves exist at whole bits. A lock of `b` bits is accepted iff
  `240·b ≥ currentLevel`, i.e. `b ≥ ceil(level in bits)`. Because the state is fractional and the readout is
  a ceiling, the required size alternates between two neighbouring sizes (dithering); the average work
  tracks the fractional level.
- **Elapsed time** is `block.timestamp − lastMintTime`, i.e. time since the previous mint (before the first
  mint: since `MINT_START`). On mainnet timestamps are multiples of 12 s and strictly increasing.
- **Floor.** `START_BITS + 2` per epoch, evaluated for the epoch of the token being minted, capped at
  `MAX_BITS`. Crossing into a new epoch needs no state change: the first mint of the epoch is simply checked
  against the higher floor.
- **What replaces the idle failsafe.** Above the floor nothing is needed: the level decays by itself, 15
  bits per idle hour. At the floor the plan's rule ("after 60 minutes without a mint the floor may be
  pierced by one epoch") is kept in continuous form: once `idle > IDLE_GRACE` the floor itself decays at the
  normal rate, by at most 2 bits, and never below `START_BITS`. So `floor − 1` is accepted after 64 idle
  minutes and `floor − 2` after 68. The relief ends with the mint that uses it.
- **Views.** `currentLevel()` and `levelAt(t)` treat `t < lastMintTime` (before `MINT_START`, or a past
  timestamp) as zero elapsed time. `requiredBits()` returns 257 while the level is above the table (A24).
- **Launch.** The level starts at `LAUNCH_BITS` at `MINT_START` and falls 1 bit per 4 minutes until somebody
  holds a solved lock that large (section 21.4).

Worked values (`START_BITS = 54`, `LAUNCH_BITS = 86`, times relative to `MINT_START`):

| time s | epoch | storedLevel before | idle | currentLevel | bits | required | action | storedLevel after |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 20640 | 0 | 20640 | 86.000 | 86 | | |
| 600 | 0 | 20640 | 600 | 20040 | 83.500 | 84 | | |
| 960 | 0 | 20640 | 960 | 19680 | 82.000 | 82 | mint level 81 → `LevelTooLow`; level 82 → ok | 19740 |
| 972 | 0 | 19740 | 12 | 19728 | 82.200 | 83 | mint level 82 → `LevelTooLow`; level 83 → ok | 19788 |
| 1200 | 0 | 19788 | 228 | 19560 | 81.500 | 82 | mint level 82 → ok | 19620 |
| 1212 | 0 | 19620 | 12 | 19608 | 81.700 | 82 | mint level 82 → ok | 19668 |
| 1224 | 0 | 19668 | 12 | 19656 | 81.900 | 82 | mint level 83 → ok (higher than required) | 19716 |
| 10224 | 0 | 19716 | 9000 | 12960 | 54.000 | 54 | floor of epoch 0 | |

Relief, epoch 3 (floor 60 bits = 14400), `storedLevel = 14437`, last mint at `T`:

| time | idle | currentLevel | required | action | storedLevel after |
|---|---|---|---|---|---|
| T + 12 | 12 | 14425 | 61 | | |
| T + 3600 | 3600 | 14400 | 60 | | |
| T + 3601 | 3601 | 14399 | 60 | | |
| T + 3840 | 3840 | 14160 | 59 | | |
| T + 3841 | 3841 | 14159 | 59 | mint level 59 → ok | 14219 |
| T + 3853 | 12 | 14400 | 60 | mint level 59 → `LevelTooLow`; level 60 → ok | 14460 |
| (other run) T + 4080 | 4080 | 13920 | 58 | relief is complete | |
| (other run) T + 50000 | 50000 | 13920 | 58 | stays there | |

---

## 10. Epochs and price

Token ids start at 1 and are sequential; `totalMinted` is the last id. There is no supply cap and no
"wall".

```
epochSize(k)     = 8 · 2^k
createdBefore(k) = 8 · (2^k − 1)                     // tokens in all earlier epochs
epochOf(id)      = bitLength(id + 7) − 4   for id ≥ 1 ;  epochOf(0) = 0
                   // ids 1–8 → 0, 9–24 → 1, 25–56 → 2, 8185–16376 → 10

priceOf(id) = PRICE_EPOCH0                              if epochOf(id) == 0
            = PRICE_STEP · createdBefore(epochOf(id))   otherwise
mintPrice() = priceOf(totalMinted + 1)
```

`epochOf`, `epochSize` and `createdBefore` are pure; for arguments beyond any reachable supply
(`epochSize(k)` for `k ≥ 253`, `createdBefore(k)` for `k ≥ 254`) they MAY revert with the arithmetic panic.

The price counts **tokens minted in earlier epochs, by id** — not living tokens (this is what the reference
contract does; burns never lower the price). It is flat inside an epoch: epoch 1 = 0.00016 ETH, epoch 2 =
0.00048, epoch 3 = 0.00112, epoch 10 = 0.16368, epoch 11 = 0.32752.

---

## 11. Payment split and rent

### 11.1 State

`accPerToken` (wei per live eligible token, scaled by `ACC_SCALE`), `joinAcc[k]`, `cursor[tokenId]`,
`liveEligible`, `burnedInEpoch[k]`, `hookDue`, `totalBurned`.

`joined(k)` ⇔ `totalMinted > createdBefore(k + 1)`.

### 11.2 Split at mint (step 10 of section 8.2; `id` and `e` as there, `price = msg.value`)

```
if e == 0:
    toHook = price                                    // first 8 tokens: everything to the hook
else:
    N = createdBefore(e)
    if id == N + 1:                                   // first mint of epoch e: epoch e−1 joins, BEFORE this mint's rent
        joinAcc[e − 1] = accPerToken
        liveEligible  += epochSize(e − 1) − burnedInEpoch[e − 1]
        emit EpochJoined(e − 1, accPerToken, liveEligible)
    if liveEligible == 0:
        toHook = price                                // nobody to pay (author's choice; unknown in the reference)
    else:
        dead    = N − liveEligible
        deadCut = RENT_STEP · dead · DEAD_TO_HOOK_BPS / 10000        // = 4.2·10¹² wei per dead token, exact
        toLive  = RENT_STEP · N − deadCut
        accPerToken += toLive · ACC_SCALE / liveEligible             // floor
        toHook  = HOOK_STEP · N + deadCut
```

`price − toHook` stays in the collection. Meaning of "the burned token's future rent is split 70/30 again":
nothing is settled at burn time; at every later mint, 30 % of each dead token's share goes to the hook and
70 % is spread over the tokens still alive (it stays in `toLive`). This is the reference's rule.

Check value (reference fork mint, `N = 8184`, `liveEligible = 4762`): price 0.16368 ETH, `toHook` =
0.0634764 ETH, 0.1002036 ETH stays, `accPerToken` rises by `floor(0.1002036·10³⁶ / 4762)`.

### 11.3 Claim

```
claimable(id) = 0                                                       if the token does not exist or is burned
              = 0                                                       if not joined(epochOf(id))
              = (accPerToken − max(cursor[id], joinAcc[epochOf(id)])) / ACC_SCALE      otherwise

claim(id):                                                              non-reentrant
    require the token exists (minted and not burned)                    else NoSuchToken
    require msg.sender is the owner of id or approved for it            else NotOwnerOrApproved
    amount = claimable(id) ; require amount > 0                         else NothingToClaim
    cursor[id] = accPerToken
    emit RentClaimed(id, owner, amount)
    payOrCredit(ownerOf(id), amount)                                    // section 11.6; never reverts the call

claimMany(ids): same per id, in the order given, one payOrCredit and one event per paid id; ids with nothing
                to claim are skipped (a repeated id is paid once); reverts NothingToClaim if the total is 0;
                reverts NoSuchToken / NotOwnerOrApproved if any id fails those checks. All cursors are
                updated and all RentClaimed events emitted before the first ETH transfer. An owner that
                cannot receive ETH is credited (11.6) and the batch goes on.
```

`RentClaimed` (and `Burned`, section 12) are emitted before the ETH transfer; events of the receiver's own
code therefore follow them in the log. `amount` in both is what the token earned, whether it was paid or
credited.

The standard ERC-721 getters (`ownerOf`, `getApproved`, …) keep the library's own error for a token that
does not exist; `NoSuchToken` is used by `claim`, `claimMany`, `burn`, `reveal` and `tokenURI`.

Transfers do not touch rent: unclaimed rent travels with the token. A token earns nothing in its own epoch.
While nobody has burned, every eligible token earns exactly `RENT_STEP` per later mint.

### 11.4 Sending the hook its share

```
amount = toHook + hookDue ; hookDue = 0
(ok, ) = HOOK.call{value: amount, gas: all remaining}("")          // empty calldata; return data not copied
if ok: emit HookFunded(amount)   else: hookDue = amount ; emit HookDeferred(amount)

flushToHook(): non-reentrant; same with amount = hookDue; reverts NothingToClaim if hookDue == 0;
               reverts TransferFailed if the call fails
```

A failing hook can never block a mint. The push MUST forward all remaining gas (no stipend and no constant;
the real hook's `receive()` is a fixed piece of accounting and since v1.2 does nothing else, section 15.2)
and MUST be the last external interaction of `mint`. A deferral cannot be forced
by choosing the gas limit: for the hook's accounting (about 30–50k gas) to run out, the collection would be
left with 1/64 of that, too little to finish the mint, so the whole transaction fails instead.

### 11.5 Invariant

At the end of every transaction:

```
address(collection).balance  ≥  Σ claimable(id) over all living tokens  +  hookDue  +  totalOwed
totalOwed  =  Σ owed(account) over all accounts
```

Why it holds: a mint adds `toLive` wei to the balance and `floor(toLive·ACC_SCALE / liveEligible)` to the
accumulator, so the `liveEligible` earning tokens together gain at most `toLive`; each claim pays
`floor(…)` of what its token gained; a token burned before its epoch joined never enters `liveEligible`;
a burned eligible token is paid (or credited, 11.6) in the burn itself and leaves `liveEligible`; a credit
moves an amount from the first term to the third without moving ETH, and a withdrawal removes the same
amount from the balance and from `totalOwed`. All rounding is down, towards the contract. The remainder (dust: a few thousand wei over 5 000 mints in `sim/results/v7_rent.md`) stays in
the contract for ever; there is no sweep. ETH forced into the contract (self-destruct) only increases the
left side. `approve`, `transferFrom` and both `safeTransferFrom` are payable in the ERC-721 library used
(and in the ABI); since v1.2 the collection overrides them and reverts `WrongPayment` when `msg.value != 0`,
so no ETH can be stranded through them. The only payable entry that accepts value is `mint`. The check is
in the four overrides only and adds no gas to `mint`.

`sim/rent_reference.py` is the integer model of sections 10–12; `sim/results/economy_vectors.json` is a
191-step trace (mint / claim / burn with the resulting `accPerToken`, `liveEligible`, balance, hook total,
reward) that the contract tests MUST reproduce. The same fuzz (random mint / claim / burn, with an owner
that refuses ETH at random and withdrawals of its credit) MUST be a Foundry invariant test; it is one in
`contracts/core` (handler with a refusing holder) and in `contracts/integration` (the three real contracts
with a vault that refuses ETH).

### 11.6 Rent that cannot be delivered (v1.2)

Rent is pushed to the owner. An owner that is a contract may refuse ETH (no `receive`, a reverting one, a
vault, an escrow). In v1.1 that made `claim`, `claimMany` and — worst — `burn` revert for such an owner, and
one such token blocked a whole `claimMany` batch. Since v1.2:

```
owed[account]      // wei credited to account and not yet withdrawn
totalOwed          // Σ owed

payOrCredit(to, amount):                           // used by claim, claimMany and burn; never reverts
    (ok, ) = to.call{value: amount, gas: all remaining}("")        // as before: empty calldata, data not copied
    if !ok: owed[to] += amount ; totalOwed += amount ; emit RentDeferred(to, amount)

withdrawOwed():        non-reentrant; pays owed[msg.sender] to msg.sender
withdrawOwedTo(to):    non-reentrant; pays owed[msg.sender] to `to`
    both: amount = owed[msg.sender] ; require amount > 0          else NothingToClaim
          owed[msg.sender] = 0 ; totalOwed −= amount
          emit OwedWithdrawn(msg.sender, to, amount)
          send amount to the receiver (all remaining gas)          else TransferFailed (whole call reverts:
                                                                   the credit is unchanged)
          `to == address(0)` reverts TransferFailed
```

- The credit belongs to the address that was the owner when the rent was settled. Only that address can
  move it (to itself or to an address it names); nobody can withdraw on behalf of another. A transfer of the
  token afterwards does not move the credit: the token's rent was settled (its cursor moved).
- A credit never expires, earns nothing, and is not part of `liveEligible` accounting.
- Gas: the payment forwards all remaining gas, exactly as in v1.1. A caller cannot turn a payment into a
  credit by choosing the gas limit unless the receiver's own code needs a very large amount: for the
  receiver to run out of gas, the caller is left with 1/64 of what the receiver got, which must still pay
  for the credit (about 45k for two fresh slots and the event). Measured (`contracts/core/test/Owed.t.sol`):
  receivers needing up to 2 M gas cannot be forced into a credit; one needing 4 M can. A forced credit loses
  nothing: the same owner withdraws it.
- Reentrancy: `claim`, `claimMany`, `burn`, `withdrawOwed`, `withdrawOwedTo` share the transient guard;
  state is final before every transfer.
- `TransferFailed` is no longer reachable from `claim`, `claimMany` or `burn`; it remains for
  `flushToHook`, `withdrawOwed` and `withdrawOwedTo`.

---

## 12. Burn and TOKEN minting

```
burnRewardAt(id, minted):
    n = epochOf(minted)
    if epochOf(id) > n: return 0                            // outside the domain: id is not minted yet
    r = n − epochOf(id)
    if r == 0: return BURN_BASE
    i = epochSize(n) − 1
    a = clamp(minted − createdBefore(n) − 1, 0, i)          // 0-based position of the last token inside epoch n
    return (BURN_BASE >> (r − 1)) · (2·i − a) / (2·i)       // floor; 0 once r − 1 ≥ 70

burnReward(id) = burnRewardAt(id, totalMinted)

burn(id):                                                    non-reentrant
    owner = owner of id ; require the token exists           else NoSuchToken
    require msg.sender is owner or approved                  else NotOwnerOrApproved
    require totalMinted > id                                 else NoNextMintYet
    require block.timestamp ≥ mintedAt(id) + BURN_DELAY      else TooFresh
    rent   = claimable(id)
    reward = burnReward(id)
    if joined(epochOf(id)): liveEligible −= 1
    else:                   burnedInEpoch[epochOf(id)] += 1
    totalBurned += 1 ; burn the ERC-721 token (the mint record stays readable)
    emit Burned(id, owner, reward, rent)
    if reward > 0: TOKEN.mint(owner, reward)
    if rent   > 0: payOrCredit(owner, rent)                  // section 11.6: an owner that refuses ETH is
                                                             // credited; the burn cannot be blocked
```

In its own epoch a token returns 1000 TOKEN. During the next epoch the amount slides linearly, by tokens
minted, from 1000 to 500; during the one after from 500 to 250; and so on, continuous at epoch borders. The
last token of an epoch can only be burned once the next epoch has begun and then gets 1000 (`a = 0`).

Check values (`burnRewardAt(id, minted)`, in TOKEN): (1, 9) = 1000; (1, 10) = 966.666…; (1, 16) =
766.666…; (1, 24) = 500; (1, 25) = 500; (1, 26) = 491.935…; (1, 56) = 250; (8185, 24568) = 750.015…;
(1, 9796) = 1.761….

Unrevealed tokens can be transferred and burned like any other. `burnRewardAt` is a pure formula: for an id
in the same epoch as `minted` it returns `BURN_BASE` whether or not the id exists.

**Burning before the pool is open is allowed** (owner decision OD-a, final: accepted as it is).
TOKEN minted by such burns cannot be traded in our pool until the opening and does not change `LAUNCH_PRICE`
or `T`. How much can exist at the opening, what a sale of it does to the fresh pool and why closing burns
before the gate would not help is in section 21.6 and threat A25.

---

## 13. Seed and reveal

### 13.1 Rule

For a token minted in block `B` with commit `c`:

```
target = B + 1
seed   = H(TAG_SEED, c, blockhash(target))        normal case
seed   = H(TAG_SEED_FALLBACK, c)                  only if the hash of `target` can no longer be read (13.3)
```

The mint transaction cannot know `blockhash(B + 1)`: that block does not exist yet. (The plan's
`prevrandao` of the mint block is known one block early, which allowed "revert unless rare" wrappers.)

### 13.2 What `tokenURI` shows

Until the seed is stored, `tokenURI` passes `revealed = false`, `seed = 0` to the renderer, which shows a
"sealed" state. After the reveal it passes the stored seed. `Collection` emits ERC-4906
`MetadataUpdate(tokenId)` at the reveal.

### 13.3 `reveal`

```
_reveal(id, strict):                           // returns false if it could not be done now
    target = mintBlock(id) + 1
    if block.number ≤ target:                  strict ? revert RevealTooEarly : return false
    age = block.number − target
    if age ≤ BLOCKHASH_WINDOW:                 h = blockhash(target) ; fallback = false
                                               if h == 0: strict ? revert HashUnavailable : return false
    else if age ≤ HISTORY_WINDOW:
        (ok, ret) = HISTORY_ADDRESS.staticcall(abi.encode(target))        // EIP-2935 "get"
        if !ok or ret.length != 32 or ret == 0: strict ? revert HashUnavailable : return false
        h = ret ; fallback = false
    else:                                      fallback = true
    seed = fallback ? H(TAG_SEED_FALLBACK, commit(id)) : H(TAG_SEED, commit(id), h)
    store seed, revealed = true, fallbackSeed = fallback
    emit Revealed(id, seed, fallback) ; emit MetadataUpdate(id)
    return true

reveal(id):        require the token was minted (burned tokens allowed) else NoSuchToken ;
                   require not revealed else AlreadyRevealed ; _reveal(id, strict = true)
revealMany(ids):   same for each; already revealed ids are skipped
```

A zero hash inside either window is treated as "not readable now", never hashed into a seed (it cannot
happen on mainnet; it protects against a chain or fork where `BLOCKHASH` misbehaves). `revealStatus(id)`
returns 0 for ids never minted and while the target hash cannot be read, 1 when `reveal` would succeed now,
2 once revealed. `commitOf`, `mintedAt`, `mintBlock`, `levelOf` return 0 for ids never minted.

Anyone may call `reveal` at any time from block `B + 2`. The fallback is allowed **only** when
`block.number − target > HISTORY_WINDOW` (8191 blocks ≈ 27.3 hours); inside the window a failing history
call reverts instead, so nobody can force the fallback (for instance by starving the call of gas).

### 13.4 Who finalises, and when

Every mint finalises older tokens, so in normal operation nobody has to care:

```
auto-reveal (step 12 of mint):
    c = revealCursor                           // starts at 1
    done = 0 ; steps = 0
    while c < id and done < REVEAL_PER_MINT and steps < REVEAL_SCAN:
        steps += 1
        if token c is revealed: c += 1 ; continue
        if !_reveal(c, strict = false): break                 // too early, or history unavailable: retry at a later mint
        done += 1 ; c += 1
    revealCursor = c
```

With one mint per block a token is revealable from the second block after its mint, so it is normally
finalised by the next mint or the one after (about one to two minutes). Two reveals per mint clear any
backlog. If minting stops, any holder, marketplace bot or the site can call `reveal`.

### 13.5 Can the result be ground or waited for?

- A miner cannot predict the seed when minting, and cannot revert on a bad one: it does not exist until the
  next block.
- The solution cannot be varied: `k` is unique for the lock; a different serial or counter is a different
  lock that needs a full solve, and its seed is just as unpredictable.
- Nobody chooses the reveal time: the target block is fixed at mint and anyone can finalise.
- Residual choice 1 (fallback), closed in v1.2: the fallback seed depends only on the commit, which the
  miner knows before sending the mint, so in v1.1 a miner could pick, among finished locks, one whose
  fallback draw was rare and then hope that **nobody at all** revealed the token for 27.3 hours (core review
  L-1). Since v1.2 a token revealed through the fallback path draws nothing: it renders the base value of
  every trait slot (section 16.2). The fallback can only be worse than or equal to any real draw, so there
  is nothing to select and nothing to wait for; the fallback seed still appears on the screen and in the
  dump as data.
- Residual choice 2 (block builder): whoever builds block `B + 1` can grind its hash (for example through
  the extra-data field) and so choose the seed of the token minted in block `B`. A miner who is, or pays, a
  block builder can pick traits. Ordinary miners cannot. Accepted by the owner (section 22.1, R1); see
  also section 26, point 1.

---

## 14. Token

ERC-20, 18 decimals, EIP-2612 `permit`, name and symbol set in the constructor: `PQuantum` and `PQ`
(section 3.4). The name is also the EIP-712 domain name; the domain version is `1`.

- The constructor mints nothing. It reverts `BadDeployment` unless `hook` has code, `collection` is neither
  zero nor the hook, `Hook.TOKEN() == address(this)` and `Hook.COLLECTION() == collection`.
- Supply is created in exactly two ways:
  - `mint(address to, uint256 amount)`: callable only by `COLLECTION` (else `NotCollection`). No cap. Used
    only by `Collection.burn`.
  - `launchMint(uint256 amount)`: callable only by `HOOK` (else `NotHook`), exactly once (else
    `LaunchAlreadyMinted`); mints `amount` to the hook and records it in `launchSupply`. The once-only rule
    is enforced by the token itself (the flag is set even for a zero amount), not only by the hook's code.
- `burn(uint256 amount)`: burns from `msg.sender`. No `burnFrom`.
- Nothing else: no owner, no minter list, no pause, no fee on transfer, no blocklist.

`totalSupply() = launchSupply + Σ burn rewards − Σ burned`. At the opening `launchSupply` = `T`
(307 321.2 TOKEN without burns before the gate).

---

## 15. Hook

Our own contract; nothing is reused from the reference besides the rules. It is developed and tested against
Uniswap v4-core tag `v4.0.0`; the fork test `test_fork_localPoolManagerIsTheDeployedCode` shows that the
PoolManager built from that tag is byte-identical to the code at `POOL_MANAGER` on mainnet. All callbacks
MUST revert `NotPoolManager` unless `msg.sender == POOL_MANAGER`, and `WrongPool` unless the key is exactly
the pool key of section 3.3.

The hook's life has two phases. **Before the opening** it only collects ETH: 25 % of every inflow is the
project share, 75 % is the *launch reserve*. No pool exists, nothing can be traded, nothing is bought back.
**The opening** (`openPool()`, possible once `Collection.totalMinted() ≥ TRADING_OPENS_AT`) turns the whole
reserve and `T = reserve / LAUNCH_PRICE` freshly minted TOKEN into a permanent full-range position and
starts trading. **After the opening** the 75 % part of every inflow is the buyback *queue*. No ETH comes
from the deployer and no TOKEN exists at deployment.

### 15.1 Permissions

Address flag bits `0x2ACC`:

| Bit | Flag | Used for |
|---|---|---|
| 13 | `beforeInitialize` | refuses every pool initialisation that reaches it |
| 11 | `beforeAddLiquidity` | refuses every liquidity addition that reaches it |
| 9 | `beforeRemoveLiquidity` | always reverts: nobody can withdraw liquidity (also blocks the zero-liquidity "poke") |
| 7 | `beforeSwap` | trading gate; block-start price; fee when ETH is the specified currency |
| 6 | `afterSwap` | fee when ETH is the unspecified currency; buyback |
| 3 | `beforeSwapReturnsDelta` | to take the fee in `beforeSwap` |
| 2 | `afterSwapReturnsDelta` | to take the fee in `afterSwap` |

No donate hooks, no after-liquidity hooks, no after-initialize hook; callbacks without a flag revert
`HookNotImplemented`.

v4 does not call a hook for actions the hook itself starts (`noSelfCall` in `Hooks.sol`; confirmed on the
mainnet fork for `initialize`, `modifyLiquidity` and `swap`). Consequences, all normative:

- The hook's own `initialize`, `modifyLiquidity` and buyback `swap` never reach the callbacks: the buyback
  pays no fee and cannot recurse.
- `beforeInitialize` and `beforeAddLiquidity` therefore only ever see *foreign* calls and refuse all of them
  (`NotAllowed`). The v1 wording "require sender == address(this)" described a condition that can never be
  true when the callback runs; implementations MAY keep the comparison, the effect is the same.
- `beforeRemoveLiquidity` cannot stop the hook itself. Liquidity is permanent because **the mainnet `Hook`
  contains no code path that calls `modifyLiquidity` with a zero or negative delta**. A test MUST check that
  the deployed bytecode contains none of the reference's owner selectors nor the testnet `sweep()` selector.

### 15.2 Money in

```
pot            // one stored number: the launch reserve while !launched, the buyback queue afterwards
launchReserve() = launched ? 0 : pot
queue()         = launched ? pot : 0

_fund(from, amount):                             // every ETH inflow, at the moment it arrives
    share = amount · PROJECT_BPS / 10000         // floor
    projectDue += share ; pot += amount − share
    emit Funded(from, amount, pot)

receive():
    if msg.sender == POOL_MANAGER or msg.sender == WETH: return        // accounted by the code that asked for it
    _fund(msg.sender, msg.value)                                       // nothing else: no call, no gas test
```

Inflows: (1) mint ETH pushed by the collection; (2) trade fees; (3) ERC-2981 royalties — marketplaces pay
the hook; ETH lands in `receive()`, WETH is converted by `unwrapRoyalties()`; (4) any ETH anyone sends.
The 25 / 75 split applies to every inflow in both phases; the project share is claimable at any time,
before and after the opening.

`receive()` MUST NOT revert for any sender or amount (short of running out of gas) and MUST NOT make any
external call. It never opens the pool. (v1.1 had one guarded self-call here, the lazy opening behind
`OPEN_GAS_FLOOR`; removed in v1.2 after market review M-1: under the Glamsterdam gas rules that Sepolia
already runs the opening costs about three times the floor, so the attempt could only fail and burned up to
759k gas of the minter's transaction.) Its cost is the same before the gate, at the gate and after it, and
does not depend on the gas it is given: about 30–50k.

**ETH between the gate and the opening.** "The phase" in this section is decided by `launched`, not by
`totalMinted`. From the 1016th mint until `openPool()` has run, every inflow — further mints, royalties,
gifts — is treated exactly as before the gate: 25 % to `projectDue`, 75 % to the launch reserve. There is
no separate bucket and no branch for that window. `openPool()` then turns the **whole** reserve of that
moment into liquidity, so `T = floor(reserve · 10¹⁸ / LAUNCH_PRICE)` holds for whatever amount has arrived,
and the pool always opens at exactly `LAUNCH_PRICE`. This is the most conservative choice: it adds no
state, no ETH waits in a queue that could not be spent (there is no pool to buy from), and a later opening
only makes the pool deeper. Tested with several real mints, burns, claims, a gift and a royalty inside the
window (`test_gate_lateOpeningTakesTheWholeReserve`, the gate invariants of `contracts/integration` and
`contracts/market`).

```
withdrawProject():   non-reentrant, anyone; amount = projectDue (revert NothingDue if 0); projectDue = 0;
                     send to PROJECT (revert TransferFailed on failure); emit ProjectPaid(amount)
unwrapRoyalties():   non-reentrant, anyone; bal = WETH.balanceOf(this) (revert NothingDue if 0);
                     WETH.withdraw(bal); _fund(WETH, bal)
```

Invariant: `address(hook).balance ≥ pot + projectDue`. Nobody can withdraw the reserve or the queue: the
reserve can only become liquidity, the queue can only be spent by the buyback. ETH that reaches the hook
without passing `_fund` (from the PoolManager through `take`, from WETH outside `unwrapRoyalties`, forced by
self-destruct or as a block reward) is in no bucket and stays for ever; so do other ERC-20 tokens, and so do
`PoolManager.donate()` amounts to the pool (they accrue to the hook's position, which is never collected).
Accepted limitations; the invariant only improves.

### 15.3 Pool opening

```
openPool():                                       non-reentrant, anyone, once
    require !launched                             else AlreadyLaunched
    require COLLECTION.totalMinted() ≥ TRADING_OPENS_AT      else TradingClosed
    reserve = pot
    T   = floor(reserve · 10¹⁸ / LAUNCH_PRICE)               // TOKEN base units
    liq = getLiquidityForAmounts(INIT_SQRT_PRICE_X96, sqrtAt(TICK_LOWER), sqrtAt(TICK_UPPER), reserve, T)
                                                  // v4-periphery LiquidityAmounts; 0 if reserve > 2⁹⁶ − 1 wei
                                                  // or liq exceeds the per-tick maximum
    require liq > 0                               else NothingToLaunch
    launched = true ; tradingSince = block.timestamp
    POOL_MANAGER.initialize(key, INIT_SQRT_PRICE_X96)
    TOKEN.launchMint(T)                           // the hook's one-time mint right (section 14)
    inside POOL_MANAGER.unlock:
        modifyLiquidity(key, {TICK_LOWER, TICK_UPPER, +liq, salt 0})
        sync(ETH) ; settle{value: ethUsed}        // sync first: anyone may have left an ERC-20 "synced"
        sync(TOKEN) ; transfer tokenUsed to POOL_MANAGER ; settle
    pot = reserve − ethUsed                       // rounding dust: the first queue
    launchEthUsed = ethUsed
    TOKEN.burn(all TOKEN the hook still holds)    // rounding dust of T, and anything sent to the hook
    emit Launched(liq, ethUsed, tokenUsed) ; emit TradingOpened(tradingSince)

beforeInitialize(…):         revert NotAllowed    (every call that reaches it)
beforeAddLiquidity(…):       revert NotAllowed    (every call that reaches it)
beforeRemoveLiquidity(…):    revert LiquidityLocked
```

- **Who opens.** Anyone, by calling `openPool()` once `Collection.totalMinted() ≥ TRADING_OPENS_AT`; the
  result does not depend on the caller, who gains nothing. Nothing else opens the pool: no mint, no
  transfer, no swap (v1.2; the lazy opening of v1.1 is removed). The 1016th mint is an ordinary mint. The
  opening time is the time of the `openPool()` transaction; the launch fee decay (15.5) starts there. The
  site shows an "open the pool" action from the gate on, and the project sends the call itself if nobody
  else has; until then trading is closed and mints keep feeding the reserve (15.2).
- **Gas.** `openPool()` is all-or-nothing: with too little gas it reverts and leaves no state. It needs
  about 393k as a transaction under the current mainnet rules (section 20) and about three times that under
  Glamsterdam pricing (the reviewer measured 1 453 650 gas, estimate 1 563 312, on live Sepolia); the caller simply sends enough.
  No constant in the contracts depends on either figure.
- **What the collection provides** (section 11.4): `Collection.totalMinted()` is a plain view, not blocked
  by the collection's guard, and counts a token from the moment its mint pushes ETH to the hook.
- **Price.** `LAUNCH_PRICE` is a constant: 0.000005 ETH per whole TOKEN. `INIT_SQRT_PRICE_X96 =
  floor(sqrt(floor(10¹⁸ · 2¹⁹² / LAUNCH_PRICE)))`. Nothing else depends on its value. The price does not
  depend on how much TOKEN NFT burns have already minted (owner decision OD-a, final).
- **Numbers without burns.** At mint 1016 the collection has taken 6.828072 ETH and pushed 2.048808 ETH to
  the hook: project share 0.512202 ETH, reserve **1.536606 ETH**, `T` = **307 321.2 TOKEN**. Burns before
  the gate raise the reserve (section 11.2: a dead token's rent share goes 30 % to the hook, and everything
  goes to the hook while no eligible token is alive). ETH gifts and royalties before the opening raise it
  too.
- **Rounding.** `liq` is rounded down, so the position takes at most `reserve` and at most `T`. Measured
  dust: 145 wei of ETH on a 6 ETH reserve, about 1.5·10⁻¹⁶ TOKEN. `testFuzz_open_rounding` covers reserves
  from 750 000 wei to 15 000 ETH.
- **Hijack.** Nobody but the hook can initialise the hook's pool key: before the hook has code the
  PoolManager rejects the empty answer of the hook address (`InvalidHookResponse`), afterwards
  `beforeInitialize` reverts, and other keys naming the hook revert `WrongPool`. The pool is therefore
  initialised inside `openPool()`, atomically with the liquidity.
- The position belongs to the hook. Liquidity is permanent (15.1).

### 15.4 Trading gate

```
tradingOpen()  = launched
tradingSince   = block.timestamp of openPool        (0 before)

_openGate():   require launched   else TradingClosed        // first step of beforeSwap and of buyback()
```

There is exactly one moment at which trading becomes possible: the `openPool` transaction. After it the hook
never calls the collection again: swaps and `buyback()` do not depend on the collection in any way (v1
latched `mintedAt(1016)` at the first swap; that read is gone). Before the opening the pool does not exist,
so the PoolManager already refuses swaps; `_openGate` is a second line of defence. Once open the gate never
closes.

### 15.5 Fee

```
feeAt(ts):                                        // bps
    if tradingSince == 0 or ts ≥ tradingSince + DECAY_WINDOW: return FEE_BPS
    if ts ≤ tradingSince: return DECAY_START_BPS
    return FEE_BPS + (DECAY_START_BPS − FEE_BPS) · (tradingSince + DECAY_WINDOW − ts) / DECAY_WINDOW      // floor

currentFee() = feeAt(block.timestamp)
```

`DECAY_WINDOW = 60` s: 50 % in the opening block, 5 % from 60 seconds later — five blocks on mainnet. Check
values (seconds after the opening → bps): +0 → 5000, +1 → 4925, +12 → 4100, +24 → 3200, +30 → 2750,
+36 → 2300, +48 → 1400, +59 → 575, +60 → 500. The decay is a deterrent for the opening block only; a trader
who waits one minute pays the standing fee.

The fee is always taken in ETH by the hook, on the gross ETH side, with `f = currentFee()`; the pool's own LP
fee is 0. ETH is `currency0`; a buy is `zeroForOne = true`.

| Swap | `zeroForOne`, `amountSpecified` | Callback | Fee (wei) | Effect |
|---|---|---|---|---|
| Buy, exact ETH in `x` | true, `−x` | `beforeSwap` | `x·f / 10000` (floor) | the pool swaps `x − fee`; the swapper pays `x` |
| Sell, exact ETH out `y` | false, `+y` | `beforeSwap` | `g − y` with `g = ceil(y·10000 / (10000 − f))` | the pool delivers `g`; the swapper receives `y` |
| Sell, exact TOKEN in | false, `−t` | `afterSwap` | `ceil(out·f / 10000)`, `out` = ETH the pool delivered | the swapper receives `out − fee` |
| Buy, exact TOKEN out | true, `+t` | `afterSwap` | `g − in` with `g = ceil(in·10000 / (10000 − f))`, `in` = ETH the pool took | the swapper pays `g` |

Order of work inside the callbacks:

```
beforeSwap:  _openGate() ; _touchBlock() ; if ETH is the specified currency: take the fee (rows 1–2)
afterSwap:   if ETH is the unspecified currency: take the fee (rows 3–4) ; then the in-swap buyback (15.6)
```

In `beforeSwap` the fee is returned as a positive *specified* delta (`BeforeSwapDelta(fee, 0)`), in
`afterSwap` as a positive *unspecified* delta (`int128 fee`); in both cases the hook then calls
`POOL_MANAGER.take(ETH, address(this), fee)` and `_fund(POOL_MANAGER, fee)`, and emits
`FeeTaken(buying, fee)`. The LP-fee override returned by `beforeSwap` is 0. `hookData` is ignored.

**Partial fills (for integrators).** Rows 1 and 2 charge the fee on the amount the swapper *specified*,
before the swap. If the swapper's own `sqrtPriceLimitX96` stops the swap early the fee is still the full
one (a buy of exact 1 ETH that fills 0.6 % pays 0.05 ETH fee; a sell for exact ETH out can end up owing
ETH). Only the swapper's own price limit triggers this; routers that bound the trade by amounts never do.
Accepted; the site and the docs MUST say "do not set a price limit, use amount limits".

**Protocol fee.** Uniswap governance can switch on a protocol fee of up to 0.1 % per direction on any pool.
It would be taken from the swap input in addition to the hook's fee, also on the hook's own buyback swaps.
Nothing breaks (all formulas use the amounts the pool reports). Not preventable.

### 15.6 Buyback and burn

Runs at the end of `afterSwap` of every swap by anyone (in-swap buyback), and in the public `buyback()`.

```
_touchBlock():                                    // in beforeSwap and in buyback(), right after _openGate()
    if block.number ≠ capBlock:
        capBlock = block.number ; spentInBlock = 0
        blockStartSqrt = current sqrtPriceX96 of the pool           // before anything traded in this block

capAt(sqrt):                                      // the per-block cap for a block that started at price sqrt
    if LIQUIDITY == 0 or sqrt == 0: return 0      // no pool (before the opening; a swept testnet hook)
    cap = (LIQUIDITY · 2^96 / sqrt) / CAP_DIVISOR // 1/125 of the pool's ETH depth at that price; both floors
    if cap == 0: return 1                         // a pool with almost no ETH left still drains the queue
    return min(cap, 2^96 − 1)

capNow():         view; 0 before the opening; capAt(blockStartSqrt) if the hook was already touched in this
                  block, else capAt(current sqrtPriceX96) — the value the first touch of this block will use

_buyback():                                       // PoolManager unlocked
    if queue == 0 or block.number ≠ capBlock: return
    cap = capAt(blockStartSqrt) ; if spentInBlock ≥ cap: return
    budget = min(queue, cap − spentInBlock)
    limit  = mulDiv(blockStartSqrt, SHIFT_Q96, 2^96)                // TOKEN price at most 1 % above the block-start price
    if current sqrtPriceX96 ≤ limit or limit ≤ MIN_SQRT_PRICE: return
    delta  = POOL_MANAGER.swap(key, {zeroForOne: true, amountSpecified: −budget, sqrtPriceLimitX96: limit}, "")
    spent  = ETH paid (≤ budget) ; bought = TOKEN received
    queue −= spent ; spentInBlock += spent
    settle `spent` ETH to the pool manager ; take `bought` TOKEN to the hook ; TOKEN.burn(bought)
    emit BoughtAndBurned(spent, bought, queue)

buyback():        non-reentrant, anyone; _openGate(); _touchBlock(); _buyback() inside POOL_MANAGER.unlock.
                  Reverts if the buyback swap or its settlement reverts.

in-swap buyback (end of afterSwap):
    if queue ≠ 0 and spentInBlock < capAt(blockStartSqrt):
        try this.buybackInSwap() {} catch {}      // buybackInSwap(): only callable by the hook itself
                                                  // (else NotAllowed); runs _buyback()
```

- **A buyback never blocks a trade** (owner decision OD-c, final: the try/catch is accepted). In `afterSwap`
  the swapper has not settled yet, so the PoolManager may not hold the TOKEN the buyback bought (a sell
  several times the pool's TOKEN side), or the caller may have left an ERC-20 "synced" (then the native
  settle reverts). In an ownerless contract with a single pool nothing may let the buyback revert somebody's
  swap. The in-swap buyback therefore runs through a self-call; if it cannot complete it is undone as a
  whole — queue, `spentInBlock`, pool state exactly as before it — and skipped; the ETH stays queued and the
  swap goes through. A caller can skip it on purpose by starving the inner call of gas; nothing is lost,
  anyone can call `buyback()`. The PoolManager still sees the hook as the swapper, so `noSelfCall` applies.
  Cost: about 3k gas per swap.
- **Two per-block limits**, the tighter wins, both shared by every buyback in the block: the cap
  `capAt(blockStartSqrt)` (ETH) and `SHIFT_BPS` (price move relative to the price before the block's first trade; that really is
  the block-start price, because every swap passes `beforeSwap` and nobody can change liquidity). "Block"
  is `block.number`. From a standing start the price limit allows `sqrt(1.01) − 1` = 0.499 % of the pool's
  ETH per block; the cap matters only after a sell in the same block.
- **What the limits bound, and what they do not.** They bound one block. Buying and selling around a
  buyback *inside one block* always loses (fuzz: at least 7.5 % of the stake). They do not bound a trader
  who buys, holds through many blocks of a large public queue, and sells: that is profitable once the queue
  exceeds `1/0.95 − 1` = 5.26 % of the pool's ETH (section 21.7, threat A26). The gain is paid from the
  ETH the buyback itself puts into the pool, never from anybody's balance.
- **The cap follows the pool** (owner decision OD-b, option C; final). `LIQUIDITY` is the liquidity of the
  hook's position, stored once in `openPool()` (`launchLiquidity()`); nobody can add or remove liquidity,
  so it never changes. The ETH depth of a full-range pool at price `sqrt` is `LIQUIDITY · 2^96 / sqrt`; the
  cap is 1/125 of it — 0.8 % of the pool's ETH, 0.0123 ETH for the 1.54 ETH opening pool — with no
  constructor argument and no setter. **It is measured at the block-start price**, the same reference the
  price limit uses, not at the current price: within one transaction or one block nothing can move it.
  A trader who pumps ETH into the pool raises the cap only from the *next* block on, only in proportion to
  the ETH that is really left in the pool at that block's start, and pays the fee both ways (tests:
  `test_cap_firstTradeOfTheBlockCannotSetItsOwnCap`, `testFuzz_cap_cannotBeInflatedInsideOneBlock`,
  `testFuzz_cap_pumpRaisesItOnlyByTheEthLeftInThePool` in `contracts/market`;
  `test_cap_cannotBeInflatedInsideOneTransaction` in `contracts/integration`). A `donate()` to the pool
  changes neither liquidity nor price and therefore not the cap. Edge cases: no division by zero (zero
  liquidity or zero price give 0); a pool drained of almost all its ETH gives a cap of at least 1 wei per
  block, so the queue is never stuck behind a zero cap; the result is clipped to 96 bits (the width of
  `spentInBlock`).
- No minimum budget: with a queue of a few wei the first eligible swap of a block still carries a buyback
  swap (+80–135k gas). Accepted for v1.1 (threat A33).
- The fee of the swap that triggered the buyback is already in the queue when it runs. The buyback never
  spends more than `queue`. `totals().tokenBurned` counts buyback burns only.

### 15.7 Royalties

`Collection.royaltyInfo(tokenId, salePrice) = (HOOK, salePrice · ROYALTY_BPS / 10000)` for every token
(reverts for `salePrice > 2^256 / 500`, where the product would overflow). ERC-2981 is advisory;
marketplaces that ignore it pay nothing.

---

## 16. Renderer

Art: **"Terminal"**, approved by the owner as rendered in `art/terminal/` (level shown). Each token is one
terminal screen: the session in which its lock was broken and, below it, the token's 256-bit seed shown
twice, as a hex dump and as a "readout" drawn from the same 32 bytes. `art/terminal/NOTES.txt` describes the
design; `art/terminal/generator.js` (with `data/traits.js`, `data/primes.js`) is the **reference renderer**.
The contract is `contracts/core/src/Renderer.sol`. (The earlier direction "Stipple" is dropped.)

The core depends only on the interface below, which is unchanged; `RENDERER` is an immutable of
`Collection`, and the `Collection` constructor requires it to have code.

```solidity
interface IRenderer {
    struct TokenData {
        uint256 tokenId;
        bytes32 seed;          // 0 while not revealed
        bool    revealed;
        bool    fallbackSeed;  // the seed came from the fallback rule (section 13.3)
        uint16  level;         // lock size in bits
        uint16  epoch;         // epochOf(tokenId)
        uint64  mintedAt;      // unix seconds
        uint64  mintBlock;
    }

    /// Full ERC-721 metadata URI (data: URI with JSON and the image), built on-chain.
    function tokenURI(TokenData calldata token) external view returns (string memory);

    /// Collection-level metadata (ERC-7572 style).
    function contractURI() external view returns (string memory);
}
```

`Collection.tokenURI(id)` reverts `NoSuchToken` for unminted or burned ids, otherwise returns
`RENDERER.tokenURI(data)`; `Collection.contractURI()` forwards.

### 16.1 Rules

- `Renderer(address primes)`: the constructor reverts `BadPrimes` unless `primes.codehash == PRIMES_CODEHASH`
  (section 4.3) and stores it as the immutable `PRIMES`. There is nothing else: no owner, no setter, no
  storage, no upgrade path, no call that can change state, no chain id check (the same contract on every
  chain). External functions: `tokenURI`, `contractURI`, `PRIMES`.
- Both views MUST NOT revert for any ABI-valid input, including `revealed = false`, levels that have no
  prime, and the largest value of every field.
- **Byte identity.** For every input `tokenURI(token)` MUST equal `PQTerminal.tokenURI(token)` of
  `generator.js`, and `contractURI()` MUST equal `PQTerminal.contractURI()`, byte for byte. The serialisation
  (attribute order, number formats, whitespace: none) is defined by `generator.js` alone. A change to the
  art is a change to `generator.js`, then to the contract, then new vectors; never the other way round.
- **What the image depends on.** This replaces the v1.1 sentence "the image MUST be a function of `seed`
  only; the level is not drawn". The approved design draws all of `TokenData`:

  | Drawn | From |
  |---|---|
  | `#<tokenId>` in the header, `pq break <tokenId>` | `tokenId` |
  | `field p = 0x…` | `level`, and the prime `p_level` read from `PRIMES` (whole up to 16 hex digits, else first 7, `..`, last 7) |
  | `lock <level> bit, prime order` | `level` |
  | `seed blockhash <mintBlock + 1>` (the reveal target, 13.1); `seed fallback, commit only` when `fallbackSeed`; `seed waits for block <mintBlock + 1>` while sealed | `mintBlock`, `fallbackSeed`, `revealed` |
  | `epoch <epoch>`, `YYYY-MM-DD HH:MM UTC` | `epoch`, `mintedAt` |
  | palette, readout, chrome, effect, polarity, cursor, prompt character; the hex dump and the readout | `seed` only |

  Every one of these is fixed at mint or at the reveal, so a token's image changes exactly once (sealed →
  revealed, announced by `MetadataUpdate`) and never afterwards. Rarity comes from the seed alone. Fixed
  text (`curve y^2 = x^3 - 3x + b`, `solve k*G = P ok`) is true of every minted lock (sections 5 to 7).
  Nothing else is drawn; the renderer never sees the miner, the serial, the commit or the curve constant.

### 16.2 Traits

The seed is 32 bytes, `s[0]` the most significant. A slot's draw selects the first value whose cumulative
weight exceeds it. The multipliers are odd, hence bijections on 16 / 8 bits: every draw is exactly uniform.

| Slot | Draw | Values and weights |
|---|---|---|
| Tier | `((s[0]·256 + s[1]) · 40503) mod 65536` | Slate 30147, Phosphor 17695, Amber 9830, Paper 5243, Cobalt 2294, Spectrum 327 (of 65536) |
| Readout | `(s[2] · 157) mod 256` | Bits 102, Bytes 70, Nibbles 54, Strip 30 |
| Chrome | `(s[3] · 157) mod 256` | Bare 87, Rule 72, Bar 51, Frame 31, Double 15 |
| Effect | `(s[4] · 157) mod 256` | None 184, Scanlines 44, Glow 20, CRT 8 |
| Polarity | `(s[5] · 157) mod 256` | Normal 243, Reverse 13 |
| Cursor | `(s[6] · 157) mod 256` | Block 141, Underline 56, Bar 33, Hollow 26 |
| Prompt | `(s[7] · 157) mod 256` | `$` 102, `>` 56, `#` 36, `%` 26, `]` 18, `:` 10, `?` 8 |

**Fallback rule (v1.2).** When `revealed` and `fallbackSeed` are both true, no slot is drawn: every slot
takes its first value — Tier Slate, Readout Bits, Chrome Bare, Effect None, Polarity Normal, Cursor Block,
Prompt `$` — whatever the seed is. The seed is still shown (seed line, slot matrix, dump) with the caption
"fallback, commit only"; only the traits ignore it. Metadata reports these values. A token revealed from a
block hash is unaffected: its look is byte-identical to v1.1. (The rule covers all seven slots, not only
the tier, so that no slot is left to select on; core review L-1.)

Clash rules, in this order; metadata reports the value after them: (1) Paper → Effect None, Polarity
Normal; (2) Spectrum → Polarity Normal; (3) Reverse → Glow becomes None, CRT becomes Scanlines. Palettes,
geometry and the four readouts are in `data/traits.js`, `generator.js` and `NOTES.txt`.

### 16.3 Sealed tokens

While `revealed` is false the renderer ignores `seed` and `fallbackSeed` and draws the sealed screen: Slate
palette, bare chrome, block cursor, `$` prompt, the seed line `waits for block <mintBlock + 1>`, the empty
slot matrix captioned `seed.bits  sealed`, and a dump of dashes. Token id, level, field prime, epoch and
date are shown as for a revealed token.

### 16.4 Metadata

`tokenURI` is `data:application/json;base64,` followed by the base64 (standard alphabet, padded) of

```
{"name":"PQuantum #<tokenId>","description":"<text>","image":"data:image/svg+xml;base64,<base64 of the SVG>","attributes":[<attributes>]}
```

with no whitespace between tokens. Attributes, in this order: for a revealed token the seven slots
`Tier`, `Readout`, `Chrome`, `Effect`, `Polarity`, `Cursor`, `Prompt` as
`{"trait_type":"<slot>","value":"<name>"}` with the names of `data/traits.js` (a sealed token has none of
them); then `Seed` with value `Sealed`, `Fallback` or `Blockhash`; then
`{"trait_type":"Level","display_type":"number","value":<level>}`, the same for `Epoch`, and
`{"trait_type":"Minted","display_type":"date","value":<mintedAt>}`. Every character of the JSON and of the
SVG is printable ASCII and none needs a JSON escape. The SVG is 1000 × 1000 user units, uses `rect`,
`text`, `path`, one or two `pattern`s and at most one `filter`; no script, no animation, no external
resource, no embedded font (every text run carries `textLength`, so the grid holds with any font).

`contractURI` is `data:application/json;base64,` and the base64 of
`{"name":"PQuantum","description":"<the same text>"}`. It has no image and no link.

### 16.5 Inputs the collection never produces

The renderer answers them without reverting, and the reference defines the answer: a `level` outside
40…256 has no prime and the field line reads `p = `; a `tokenId` of 48 digits or more pushes the
right-aligned header to a negative `x` (the id is still printed in full); any `mintedAt` up to 2⁶⁴ − 1 is a
valid date of the proleptic Gregorian calendar; `mintBlock + 1` cannot overflow. Malformed calldata (a
boolean that is not 0 or 1, dirty high bits) is rejected by the ABI decoder like in any contract; the
collection cannot send it.

### 16.6 Implementation and evidence

- One contract, `Renderer`: 9 994 bytes of runtime code (limit 24 576), creation code 10 186 bytes plus one
  constructor word. It needs Cancun (`MCOPY`) and nothing newer. Deployment used 2 218 333 gas on a local
  chain; at the ratio the other contracts showed on Sepolia (about 7×, roughly 1 580 gas per byte of code)
  expect about 15.6 million gas there.
- `tokenURI` gas, section 20.4: about 0.53 M sealed, 0.6 to 1.6 M revealed; the base64 passes are most of it.
- Vectors: `contracts/core/tools/gen_renderer_vectors.js` writes `contracts/core/test/fixtures/renderer.json`
  from `generator.js` (864 tokens — the 739 of v1.1, of which the 733 non-fallback ones are unchanged to the
  byte, plus 125 fallback tokens added in v1.2 whose seeds would draw every value of every slot: every tier with every readout, every value of every slot on every tier,
  every raw clash combination, all 217 levels, levels without a prime, token ids from 1 to 2²⁵⁶ − 1, date and
  block edge cases, sealed and fallback states, extreme seeds; for each the SHA-256 of the SVG and of the
  whole URI). `--check` fails if the committed file is stale.
- Tests (`contracts/core/test/Renderer.t.sol`, no FFI): byte identity on all vectors; exact trait weights
  by enumerating all 65 536 tier draws and all 256 draws of each slot; clash rules; distribution over 60 000
  seeds; JSON validity and attributes; never reverts (two fuzz tests, 1000 runs each); gas; no storage
  access and no state-changing opcode in the code; the collection passes its stored data unchanged.
- The deploy script compares a deployed renderer with the reference before anything depends on it
  (section 27.3 step 2).
- `art/terminal/onchain/` holds SVGs decoded from the contract's own `tokenURI`, and their PNGs
  (`contracts/core/tools/extract_renderer_samples.js`).

---

## 17. External interfaces

Standard interfaces (ERC-721, ERC-721 Metadata, ERC-165, ERC-2981, ERC-4906 events, ERC-20, EIP-2612,
Uniswap v4 `IHooks` and `IUnlockCallback`) are implemented as published and not repeated.

### 17.1 Collection

```solidity
interface ICollection /* is IERC721, IERC721Metadata, IERC2981, IERC4906 */ {
    // ---- mining
    function mint(uint16 level, uint64 serial, uint64 counter, uint256 n, uint256 k)
        external payable returns (uint256 tokenId);
    function mintPrice() external view returns (uint256);
    function priceOf(uint256 tokenId) external pure returns (uint256);
    function currentLevel() external view returns (uint256 units);            // for the next mint, now
    function levelAt(uint256 timestamp) external view returns (uint256 units); // assuming no mint until then
    function requiredBits() external view returns (uint16);
    function floorBits(uint256 epoch) external view returns (uint16);
    function levelState() external view returns (uint32 storedLevel, uint64 lastMintTime, uint64 lastMintBlock);
    function serialUsed(address miner, uint64 serial) external view returns (bool);
    function primeOf(uint16 level) external view returns (uint256 p);
    function lockRoot(address miner, uint16 level, uint64 serial, uint64 counter) external view returns (bytes32);
    function lockOf(address miner, uint16 level, uint64 serial, uint64 counter)
        external view returns (uint256 p, uint256 b, uint256 gx, uint256 gy, uint256 px, uint256 py); // reverts BadCurve
    function isPrime(uint256 n) external view returns (bool);                  // section 6.3, for cross-checks

    // ---- epochs
    function totalMinted() external view returns (uint256);
    function totalBurned() external view returns (uint256);
    function totalSupply() external view returns (uint256);                    // minted − burned
    function epochOf(uint256 tokenId) external pure returns (uint256);
    function epochSize(uint256 epoch) external pure returns (uint256);
    function createdBefore(uint256 epoch) external pure returns (uint256);
    function currentEpoch() external view returns (uint256);                   // epochOf(totalMinted + 1)

    // ---- token records (readable after burn)
    function mintedAt(uint256 tokenId) external view returns (uint64);
    function mintBlock(uint256 tokenId) external view returns (uint64);
    function levelOf(uint256 tokenId) external view returns (uint16);
    function commitOf(uint256 tokenId) external view returns (bytes32);        // before the reveal; see below
    function seedOf(uint256 tokenId) external view returns (bytes32 seed, bool revealed, bool fallbackSeed);

    // ---- reveal
    function reveal(uint256 tokenId) external;
    function revealMany(uint256[] calldata tokenIds) external;
    function revealCursor() external view returns (uint256);
    function revealStatus(uint256 tokenId) external view returns (uint8);      // 0 too early, 1 revealable now, 2 revealed

    // ---- rent and burn
    function claimable(uint256 tokenId) external view returns (uint256);
    function claim(uint256 tokenId) external returns (uint256 amount);
    function claimMany(uint256[] calldata tokenIds) external returns (uint256 total);
    function burnReward(uint256 tokenId) external view returns (uint256);
    function burnRewardAt(uint256 tokenId, uint256 minted) external pure returns (uint256);
    function canBurn(uint256 tokenId) external view returns (bool ok, bool hasNext, uint256 readyAt);
    function burn(uint256 tokenId) external returns (uint256 reward);
    function accPerToken() external view returns (uint256);
    function liveEligible() external view returns (uint256);
    function joinAcc(uint256 epoch) external view returns (uint256);
    function burnedInEpoch(uint256 epoch) external view returns (uint256);
    function hookDue() external view returns (uint256);
    function flushToHook() external;
    // rent that could not be delivered (section 11.6, v1.2)
    function owed(address account) external view returns (uint256);
    function totalOwed() external view returns (uint256);
    function withdrawOwed() external returns (uint256 amount);              // to msg.sender
    function withdrawOwedTo(address to) external returns (uint256 amount);  // msg.sender's credit, to `to`

    // ---- wiring (immutables)
    function PRIMES() external view returns (address);
    function RENDERER() external view returns (address);
    function TOKEN() external view returns (address);
    function HOOK() external view returns (address);
    function START_BITS() external view returns (uint16);
    function LAUNCH_BITS() external view returns (uint16);
    function MINT_START() external view returns (uint64);
    function contractURI() external view returns (string memory);

    event Mined(uint256 indexed tokenId, address indexed miner, uint16 level, uint64 serial, uint64 counter,
                uint256 n, uint256 k, bytes32 commit, uint256 price, uint256 storedLevel);
    event Revealed(uint256 indexed tokenId, bytes32 seed, bool fallbackSeed);
    event EpochJoined(uint256 indexed epoch, uint256 accPerToken, uint256 liveEligible);
    event RentClaimed(uint256 indexed tokenId, address indexed to, uint256 amount);
    event Burned(uint256 indexed tokenId, address indexed owner, uint256 reward, uint256 rent);
    event HookFunded(uint256 amount);
    event HookDeferred(uint256 amount);
    event RentDeferred(address indexed to, uint256 amount);                    // v1.2: credited instead of paid
    event OwedWithdrawn(address indexed account, address indexed to, uint256 amount);   // v1.2
    event MetadataUpdate(uint256 _tokenId);                                    // ERC-4906, at every reveal

    error NotStarted();
    error OneMintPerBlock();
    error WrongPayment();
    error BadLevel();
    error LevelTooLow();
    error SerialUsed();
    error BadCurve();
    error BadOrder();
    error BadSolution();
    error NoSuchToken();
    error RevealTooEarly();
    error AlreadyRevealed();
    error HashUnavailable();
    error NotOwnerOrApproved();
    error NothingToClaim();
    error NoNextMintYet();
    error TooFresh();
    error TransferFailed();
    error Reentrancy();
    error BadDeployment();
}
```

v1.2: `approve`, `transferFrom`, `safeTransferFrom(address,address,uint256)` and
`safeTransferFrom(address,address,uint256,bytes)` keep their ERC-721 signatures (payable in the ABI) and
revert `WrongPayment` when `msg.value != 0`. `claim`, `claimMany` and `burn` no longer revert
`TransferFailed`: an owner that cannot receive ETH is credited (`RentDeferred`). No error was added or
removed.

`commitOf` returns the commit before the reveal; after the reveal an implementation MAY have overwritten it
with the seed (then it returns 0). The site and tests take the commit from the `Mined` event.
`supportsInterface` returns true for `0x01ffc9a7`, `0x80ac58cd`, `0x5b5e139f`, `0x2a55205a`, `0x49064906`.
`canBurn`: `hasNext = totalMinted > id`, `readyAt = mintedAt + BURN_DELAY`, `ok` = both gates pass and the
token exists. Constructor: `Collection(name, symbol, primes, renderer, token, hook, startBits, launchBits,
mintStart)`; it reverts `BadDeployment` unless every check of section 27.2 passes. `mint` has selector
`0x20895295` in the compiled contract and in the miner.

### 17.2 Token

```solidity
interface IToken /* is IERC20, IERC20Metadata, IERC20Permit */ {
    function mint(address to, uint256 amount) external;     // only COLLECTION, unlimited (NFT burns)
    function launchMint(uint256 amount) external;           // only HOOK, exactly once (pool opening)
    function burn(uint256 amount) external;                 // caller's own balance
    function COLLECTION() external view returns (address);
    function HOOK() external view returns (address);
    function launchMinted() external view returns (bool);
    function launchSupply() external view returns (uint256);    // amount of the launch mint, 0 before
    error NotCollection();
    error NotHook();
    error LaunchAlreadyMinted();
    error BadDeployment();
}
```

There is no `GENESIS_SUPPLY`. `Collection` uses only `mint`, `COLLECTION()` and `HOOK()`; `Hook` uses only
`launchMint`, `burn`, `balanceOf` and `transfer`.

### 17.3 Hook

```solidity
interface IHook /* is IHooks, IUnlockCallback */ {
    function openPool() external;
    function buyback() external;
    function buybackInSwap() external;          // internal step of afterSwap; NotAllowed for everyone but the hook
    function withdrawProject() external;
    function unwrapRoyalties() external;
    // plus a payable receive() as specified in section 15.2

    function launched() external view returns (bool);
    function tradingOpen() external view returns (bool);          // == launched()
    function tradingSince() external view returns (uint64);       // time of openPool, 0 before
    function currentFee() external view returns (uint256 bps);
    function feeAt(uint256 timestamp) external view returns (uint256 bps);
    function queue() external view returns (uint256);             // 0 before the opening
    function launchReserve() external view returns (uint256);     // 0 after the opening
    function launchEthUsed() external view returns (uint256);
    function projectDue() external view returns (uint256);
    function launchLiquidity() external view returns (uint128);   // the hook's position; 0 before the opening
    function capNow() external view returns (uint256);            // section 15.6; 0 before the opening
    function capState() external view returns (uint256 capBlock, uint256 spentInBlock, uint160 blockStartSqrt);
    function poolKey() external view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks);
    function totals() external view returns (uint256 funded, uint256 fees, uint256 spentOnBuyback, uint256 tokenBurned, uint256 projectPaid);

    function POOL_MANAGER() external view returns (address);
    function TOKEN() external view returns (address);
    function COLLECTION() external view returns (address);
    function WETH() external view returns (address);
    function PROJECT() external view returns (address);
    function LAUNCH_PRICE() external view returns (uint256);
    function TRADING_OPENS_AT() external view returns (uint256);
    function CAP_DIVISOR() external view returns (uint256);       // 125
    function INIT_SQRT_PRICE_X96() external view returns (uint160);

    event Launched(uint128 liquidity, uint256 ethUsed, uint256 tokenUsed);
    event TradingOpened(uint64 since);
    event Funded(address indexed from, uint256 amount, uint256 queue);
    event FeeTaken(bool buying, uint256 amount);
    event BoughtAndBurned(uint256 spent, uint256 burned, uint256 queue);
    event ProjectPaid(uint256 amount);

    error NotPoolManager();
    error WrongPool();
    error NotAllowed();
    error LiquidityLocked();
    error TradingClosed();
    error AlreadyLaunched();
    error NothingToLaunch();
    error NothingDue();
    error TransferFailed();
    error Reentrancy();
    error BadDeployment();
    error HookNotImplemented();
}
```

`Funded.from` is the sender for `receive()`, `POOL_MANAGER` for fees, `WETH` for unwrapped royalties. The
third field of `Funded` is the launch reserve before the opening and the queue afterwards. At all times
`totals().funded == launchReserve + queue + projectDue + spentOnBuyback + projectPaid + launchEthUsed`.
The public constants `FEE_BPS`, `DECAY_START_BPS`, `DECAY_WINDOW`, `SHIFT_BPS`, `SHIFT_Q96`, `PROJECT_BPS`,
`TICK_SPACING`, `TICK_LOWER`, `TICK_UPPER`, `HOOK_FLAGS` have getters too. Constructor:
`Hook(poolManager, token, collection, weth, project)`; it reverts `BadDeployment` unless the hook's own
address carries exactly the flag bits `0x2ACC` and no address argument is zero. There is no cap argument
(section 15.6). The hook's interface of the collection (`ICollectionGate`) is `totalMinted()` alone.

### 17.4 Renderer

Section 16.

### 17.5 How the contracts use each other (complete list)

| From → to | Call | When | Failure handling |
|---|---|---|---|
| `Collection` → `Hook` | plain ETH transfer, empty calldata, **all remaining gas**, return data ignored (`receive()`) | last interaction of every `mint`; `flushToHook()` | `mint`: amount moved to `hookDue`, `HookDeferred`, mint succeeds. `flushToHook`: `TransferFailed` |
| `Collection` → `Hook` | `TOKEN()`, `COLLECTION()` | constructor only | `BadDeployment` |
| `Collection` → `Token` | `mint(owner, reward)` | `burn`, when `reward > 0` | reverts the burn |
| `Collection` → token owner | plain ETH transfer, all remaining gas | `claim`, `claimMany`, `burn` | credited: `owed`, `RentDeferred` (section 11.6) |
| `Collection` → credited account or the address it names | plain ETH transfer, all remaining gas | `withdrawOwed`, `withdrawOwedTo` | `TransferFailed`, credit unchanged |
| `Collection` → `Token` | `COLLECTION()`, `HOOK()` | constructor only | `BadDeployment` |
| `Collection` → `Renderer` | `tokenURI(TokenData)`, `contractURI()` | views | propagates |
| `Collection` → `Primes` | `extcodecopy`; `codehash` in the constructor | every lock check | `BadDeployment` |
| `Hook` → `Collection` | `totalMinted()` | `openPool()` only | `TradingClosed` / the revert propagates |
| `Hook` → `Token` | `launchMint(T)` once; `burn(amount)`; `balanceOf(hook)`; `transfer(POOL_MANAGER, amount)` | `openPool()`; every buyback | reverts the surrounding call (the in-swap buyback is skipped instead) |
| `Hook` → `PROJECT` | plain ETH transfer | `withdrawProject()` | `TransferFailed` |
| `Token` → `Hook` | `TOKEN()`, `COLLECTION()` | constructor only | `BadDeployment` |
| marketplaces → `Hook` | ETH or WETH royalties (`royaltyInfo` names the hook) | sales | ETH: `receive()`; WETH: `unwrapRoyalties()` |

Nothing else crosses a contract boundary. The hook never pulls ETH from the collection. The collection
never reads hook state after its constructor. The hook does not use `Collection.mintedAt` any more.
`Token` calls nobody after its constructor.

---

## 18. Miner requirements (non-normative except where it says MUST)

The engine interface in `miner/README.md` is unchanged: an instance is `{p, a, b, gx, gy, n, px, py}`. What
changes is where the instance comes from.

1. **Derive.** From `(chainId, collection, address, level, serial, counter)` compute `root`, `b`, `G`, `P`
   exactly as in section 5 (`a = p − 3`). MUST match `Collection.lockOf` and the vectors.
2. **Find a prime-order curve.** For `counter = 0, 1, 2, …`: skip degenerate `b`; discard curves with a
   2-torsion point (`x³ − 3x + b` has a root: `gcd(x^p − x, f) ≠ 1`; about 2/3 of all curves); count points
   of the rest by baby-step giant-step over the Hasse interval (about `2.5·p^(1/4)` group operations) or a
   kangaroo walk if memory matters; keep the first counter whose order is prime, `≠ p`, and passes 6.4.
   Before solving, run the exact contract check (`isPrime` of section 6.3, bit-exact, and `n·G = O`) and,
   in addition, an independent strong primality test (the miner uses 13 fixed and 24 random bases): a
   composite that fooled the contract's bases would be accepted on-chain but would not give a cyclic group,
   and the solve could fail.
   Measured: 44–127 counters tried per lock at 54–64 bits (theory `≈ 1.575·b`,
   `sim/results/v6_order_search.md`). Time of the whole search in the wasm engine (batched BSGS, one
   thread, `miner/BENCHMARK.md`): about 0.8 % of a one-core solve at 54 bits, 0.1 % at 64, below 0.01 %
   from 72; in absolute terms 0.23 s at 64 bits, 4.4 s at 80, 33 s at 88, 13.7 minutes at 96. See section 23
   for larger levels.
3. **Solve** `k·G = P` (unchanged engines). Persist progress: the job (curve search included) is keyed by
   `(chainId, collection, miner, level, serial)`, because the root is unknown until the counter is found;
   the distinguished-point data is keyed by `root` once the counter is fixed.
4. **Submit** `mint(level, serial, counter, n, k)` **from exactly the address the lock was derived for**
   (section 8.1; the solution record carries it) with `value = mintPrice()`, after a successful `eth_call`
   simulation. On `OneMintPerBlock`, `LevelTooLow` or `WrongPayment` (epoch boundary) keep the solution and
   resubmit; it does not expire. Gas limit: the node's estimate with the usual margin, for every mint
   including the 1016th (v1.2: the "+600 000 near the gate" rule of v1.1 is withdrawn; no mint opens the
   pool and no mint costs more because of the gate). The site offers `Hook.openPool()` as a separate
   action while `totalMinted() ≥ 1016` and `Hook.launched()` is false.
5. **Policy** (from A5, confirmed here): aim at `requiredBits()` with margin 0; never abandon or re-target
   a lock by itself when the level rises (changing jobs is the user's or the site's decision); hold finished
   solutions and submit when valid — a held solution of level `b` is "waiting" while `240·b <
   currentLevel()` and becomes valid as the level decays; use a fresh serial per lock (lowest unused);
   when the level sits on the floor (`requiredBits() ≤ floorBits(currentEpoch())`) and the 90th-percentile
   finish time (1.7× expected) is after the epoch ends, aim at the next epoch's floor. When an epoch ends
   is not on-chain — it depends on future mints — and no view is added for it: the site estimates it as
   `(createdBefore(currentEpoch() + 1) − totalMinted()) × 60 s`, all three being existing views; without an
   estimate the miner aims at `requiredBits()`. Show expected time, never a progress bar to 100 %.
6. A submitted transaction reveals `k`, but `k` is useless to anyone else (section 22, A4). A private
   mempool is optional; it only avoids paying for a revert when someone else takes the block.

---

## 19. Test vectors

### 19.1 Lock vectors — `sim/results/lock_vectors.json`

Generated by `python3 sim/lock_reference.py vectors` (solutions for the 54- and 64-bit locks come from the
project's miner and are stored in `sim/results/lock_vectors_k.json`); re-checked by
`python3 sim/lock_reference.py check sim/results/lock_vectors.json`. The miner and the contracts MUST pass it.
(The fixed-curve vector generator that `curves/` once held is removed; `sim/lock_reference.py` is the only
generator.)

Format (`format: "lock-vectors"`, `version: 1`): all numbers are `0x` hex strings unless noted;
`chainId = 1`, `collection = 0x00000000000000000000000000000000000c0117` (tests use a library entry point
that takes the chain id and collection address, or set them with cheat codes).

| Key | Content |
|---|---|
| `tags` | the eight tag values |
| `mrRounds`, `embedMax` | 16, 32 |
| `mrBasesExample` | `n` and its 16 Miller–Rabin bases |
| `accepted[]` | `level, miner, serial, counter` (decimal), `p, root, b, Gx, Gy, Px, Py, n, k, commit`, `gIncrements, pIncrements`, and a seed example: `blockhash, seed, seedFallback`. Levels 40, 40, 40, 41, 44, 48, 54, 54, 64 |
| `orderOnly[]` | the same without `k`: valid curves at 72, 80, 90, 96, 128, 160, 192, 255, 256 bits; the order proof must pass, and `mint` with `k = n − 1` must fail with `BadSolution` |
| `rejected[]` | `name, miner, level, serial, counter, n, k, expect` (`BadCurve` / `BadOrder` / `BadSolution`), `detail` (informative). Ten cases for each of two locks: wrong `k`; `k + n`; `k = 0`; the same calldata from another sender; another serial; another prime in the Hasse interval; even `n`; `n = p`; `n` outside the Hasse interval; an odd composite `n` in the Hasse interval with `n·G = O` |

One vector in full (level 54, anvil account 0, serial 0):

```
miner    0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266      level 54   serial 0   counter 0
p        0x2957b14c85a63f
root     0xcf3b460d1f597b15744f17c36ffd24513e936c62e5019d3cda8acbff610512ab
b        0x68c5ecad2466c
G        (0x2134352e8486d3, 0xd728d97e8ea1e)             0 increments
P        (0x4e662a99dd107, 0x1d6353c8664d31)             1 increment
n        0x2957b14e4e2d0f
k        0xaa0812e65dc0
commit   0xa704d72ebcf7d9c1951e726ca3ef0063721439ff3743c5d87aeb7e4d2818a3ad
with blockhash 0x948ccad1a0794653c620b82d23e1c4082816e46160ca2d86ffbade46e93f1f4d:
seed     0x6ed01971bda3c7c189a2fb689ced0f4832db218fcdecd1b2c6647fed228ce464
fallback 0x73f4f372f30fc5b9d7a92f9556d3ff40c3e604a746916541d6d7bea2ccceef82
```

End-to-end contract tests deploy `Collection` with `START_BITS = LAUNCH_BITS = 40` so that the 40–48-bit
vectors can be minted. Four accepted vectors share `(anvil account 0, serial 0)` at levels 40, 44, 54 and
64, and a `(miner, serial)` pair can be minted once whatever the level, so each vector is minted in a fresh
state (or a fresh deployment); they cannot all be minted in one.

### 19.2 Other vectors

- Controller: the two tables in section 9. The contract tests MUST also fuzz `currentLevel` against a
  direct transcription of the pseudocode.
- Economy: `sim/results/economy_vectors.json` (section 11.5) and the check values in sections 10–12.
- Fee decay and fee amounts: section 15.5 check values (60 s window); for the four swap kinds at `f = 500`: 1 ETH exact in
  → fee 0.05 ETH; 0.01 ETH exact out → gross 0.010526315789473685, fee 0.000526315789473685; pool delivered
  0.519455 ETH → fee `ceil(0.519455e18 · 500 / 10000)`.
- Hook: fork tests against mainnet, covering every row of section 15.5, the gate, both buyback limits,
  `openPool` (direct, with too little gas, after several pushes past the gate, rounding fuzz, hijack attempts; that no push opens the pool at any gas limit) and each revert of
  15.3. Opening check values without burns: reserve 1 536 606 000 000 000 000 wei, project share
  512 202 000 000 000 000 wei, `T` = 307 321.2·10¹⁸.
- Integration (`contracts/integration`): the three real contracts together through mint 1016 and beyond, with
  real locks; the window between the gate and `openPool()`; the credit ledger with a vault that refuses ETH.

---

## 20. Gas

### 20.1 Collection (measured)

Whole transactions, cold state, epoch 1, one auto-reveal, forge 1.5.1, solc 0.8.35 via-IR, 200 runs,
`evm_version = osaka` (EIP-7883 `MODEXP` pricing), isolate mode; `contracts/core/snapshots/Collection.json`.
**The hook in these runs is a test double** (two counters and an event, like `_fund`), not the real hook;
see the adjustments below the table.

| Call | Gas | v1 estimate |
|---|---|---|
| `mint` 40 bits, returning miner | 240 283 | |
| `mint` 54 bits, returning miner | 262 771 (274 270 with a full-length `k`) | 250–260k |
| `mint` 54 bits, first mint of an address | 309 480 | 285–295k |
| `mint` 64 bits, returning miner | 295 962 | 280k |
| `mint` 64 bits, first mint of an address | 330 162 | 315k |
| `mint` 80 bits, returning miner (probe) | 329 481 | 300–310k |
| `mint` 80 bits, first mint of an address (probe) | 363 681 | 335–345k |
| `mint` 128 bits (probe) | 434 476 | 425k |
| `mint` 256 bits (probe) | 668 015 | about 650k |
| first mint of an epoch (42 bits) | 278 290 | +25k |
| failing `mint` (`OneMintPerBlock`, `WrongPayment`, `LevelTooLow`) | 25 142 – 26 583 | 25–30k |
| `claim` (later / first claim of a token) | 45 882 / 62 982 | 45–60k |
| `claimMany`, 3 ids (2 paid) | 87 622 | |
| `burn` (owner already holds TOKEN, with rent / own epoch, no rent / first TOKEN of the owner, with rent) | 79 111 / 103 959 / 113 311 | 90–110k |
| `reveal` (`BLOCKHASH` / history contract) | 39 078 / 46 261 | 45–50k |
| `flushToHook` | 106 231 | |

(v1.2 figures. Every `mint` row is unchanged to the gas unit from v1.1: the no-value overrides and the credit
ledger are not on the mint path. `claim` / `burn` gained 23–46 gas for the `payOrCredit` branch. A payment
that ends as a credit costs about 45k more: two fresh storage slots and the event.)

"Probe": no discrete log of 80 bits or more can be solved in a test run, so the mint is measured with a
harness that runs the complete real check on an order-only vector with a random full-length `k` and only
skips enforcing `k·G == P`. The same probe at 54 bits costs 274k against 263k for the real vector, whose
`k` happens to be 48 bits long; the probe is the fairer figure. The v1 estimates were 3–8 % low.

So a mint costs **about 0.33–0.37 million gas at the levels the simulation expects (75–90 bits)**; the
reference mint costs 0.16–0.20 million.

With the real hook (measured in `contracts/integration` with the two real contracts wired together and real
locks; transaction gas, mainnet fork; the Sepolia fork with the testnet variants is within 1 %):

| Situation | Gas of the mint |
|---|---|
| mint #1 (epoch 0, 40-bit lock) | 289 152 |
| mint #601 (epoch 6, 50-bit lock) | 268 599 |
| mint #1016 (reaches the gate; the pool stays closed) | 277 708 |
| mint #1017 (first of epoch 7: epoch 6 joins; pool still closed) | 297 836 |
| lowest call gas with which mint #1016 succeeds | 228 601 |
| `openPool()` called after the gate | 393 320 |

(v1.2. In v1.1 mint #1016 cost 631 329 when it opened the pool, and every mint before the gate paid about
5.5k for a refused opening attempt; both are gone.) A mint at or after the gate costs what its neighbours
cost. For every gas limit from the lowest one upwards the mint succeeds, the hook is paid, nothing is
deferred and the pool stays closed; the gas used does not depend on the limit
(`test_gate_mintGasDoesNotDependOnTheGate`, `test_audit_gate_gasSweep_realCollection_noHalfState`: a sweep
from 150k to 3 M in 10k steps).

**No gas-dependent constant.** After v1.2 no constant in `Collection`, `Hook` or `Token` is an amount of
gas, and none of them reads `gasleft()` to decide anything. Every ETH transfer forwards all remaining gas.
The only place where gas decides an outcome is the EVM's own 63/64 rule around the in-swap buyback's `try`
(section 15.6: a swap sent with too little gas skips the buyback instead of failing), which holds under any
pricing. The figures of this section are measurements under the current mainnet rules, not parameters.
Sepolia already runs the Glamsterdam repricing (state creation at about 1 530 gas per new state byte): there
the same calls cost several times more (reviewer's figures: `openPool()` 1.45 M, a mint about 0.85–0.9 M, deployment of the
five contracts about 88–92 M in total), and nothing in the contracts needs to change for it. Senders use the
node's estimate.

### 20.2 Lock check alone (prototype, unchanged from v1)

Measured with `docs/seed/LockVerifier.sol`, same compiler settings. Sections 5–7 only:

| Level | Order shape + embedding | Miller–Rabin (16) | hash-to-curve (each; varies with increments) | `n·G` | `k·G` | Lock check total |
|---|---|---|---|---|---|---|
| 54 | 3.7k | 24k | 1.6–6.6k | 42–45k | 37–43k | 115–128k |
| 64 | 3.7k | 27k | 1.7k | 57k | 56k | 148k |
| 72 | 3.7k | 31k | 3.4k | 59k | 59k | 160k |
| 80 | 3.7k | 33k | 10k (unlucky) | 64k | 63k | 179k |
| 90 | 3.7k | 33k | 4.0k | 78k | 78k | 205k |
| 96 | 3.7k | 35k | 2.3k | 86k | 86k | 222k |
| 128 | 3.7k | 43k | 2.8k | 114k | 114k | 291k |
| 256 | 3.7k | 77k | 4.8k | 213k | 213k | 518k |

Possible savings, none required: a windowed multiplication (≈ −15 % on the two multiplications), fewer
Miller–Rabin rounds (≈ 1.5–2k each).

### 20.3 Hook (measured)

Whole router call with a minimal test router, each call its own transaction, isolate mode, local layer,
solc 0.8.26 via-IR, cancun; excludes the 21 000 intrinsic gas; includes the router's unlock, settlement and
refund.

| Call | Gas |
|---|---|
| sell exact TOKEN in, first trade of the block, buyback spends the cap | 250 277 |
| buy exact ETH in, first trade of the block, buyback to the price limit | 192 373 |
| sell exact TOKEN in, no buyback | 114 025 |
| sell exact ETH out, no buyback | 114 870 |
| buy exact TOKEN out, no buyback | 121 352 |
| buy exact ETH in, no buyback | 114 893 |
| `buyback()` | 119 563 |
| `openPool()`, direct call (collection double) | 391 124 |

(Re-measured after the pool-relative cap replaced the constant: the cap costs one division, the figures
moved by well under 1 %.) With the real contracts wired together on the mainnet fork, as transactions
including the 21 000 (`contracts/integration`, `test_gas_fullFlows`, v1.2): buy exact ETH in with buyback
208 384, second buy in the block 139 974, sell exact TOKEN in 139 008, `buyback()` 140 853,
`openPool()` 393 320, `withdrawProject()` 85 032, rent `claim` 68 043, `claimMany` of 3 tokens (3 transfers)
137 570, NFT `burn` with rent and TOKEN mint 101 006; testnet only (local layer): `TestnetHook.sweep()`
143 609, `TestnetCollection.sweep()` 30 908.

Deployed code (v1.2, runtime / creation bytes; limit 24 576 / 49 152): `Collection` 15 392 / 17 539,
`TestnetCollection` 15 692 / 17 915, `Hook` 18 072 / 19 182, `TestnetHook` 20 214 / 21 423, `Token`
5 418 / 7 718, `Renderer` 9 994 / 10 186, Primes 6 945.

A buyback adds roughly 70–135k gas to the swap that carries it; the `try` wrapper about 3k. Not measured:
`unwrapRoyalties()` alone, and anything through Uniswap's Universal Router.

### 20.4 Renderer (measured)

`tokenURI` is a view, so nobody pays for it; what matters is the gas cap a node puts on `eth_call`. Measured
in `contracts/core` (`test_renderer_gas_*`, `snapshots/Renderer.json`) over the 864 vectors, as the gas of
the call plus 21 000 and the calldata. The spread inside a tier comes from the readout and the seed (how
many marks are lit), not from the palette.

| Token | Lightest vector | Heaviest vector |
|---|---|---|
| sealed | 532 136 | 604 089 |
| Slate | 611 943 | 1 554 198 |
| Phosphor | 729 555 | 1 183 022 |
| Amber | 733 046 | 1 221 289 |
| Paper | 636 734 | 1 525 162 |
| Cobalt | 735 519 | 1 145 064 |
| Spectrum | 659 667 | 1 636 271 |

Worst case found: 1 636 271 (Spectrum, Bits readout with all 256 bits lit, CRT effect, bar chrome, a
78-digit token id, level 256). `contractURI`: 33 380. The returned URI is 7 to 16 KB. About three quarters
of the gas is the two base64 passes (the SVG, then the JSON that contains it).

---

## 21. Simulation evidence

Scripts: `sim/model.py` (extended: ceiling readout, continuous relief, launch options, calibration),
`sim/controller_validation.py` (new), results in `sim/results/v1_pace.md … v5_floor.md`. Model as in the A5
report: 12 s blocks, one mint per block, Rayleigh solve times, power-law miners (1–1000 cores each), every
miner holds finished solutions and submits when valid.

### 21.1 Calibration — reconciling "48" and "54"

The A5 runs assumed one core solves **48** bits in 10 s. The benchmark measured 1.1–2.1 s at 48 bits and
8.3 s (extrapolated) to 11.4 s (measured, loaded machine) at **54** bits on one Apple M6 core, with 13–16 s
estimated for an older laptop core. So every level in the A5 tables is about 6 bits low for real hardware,
and A5's recommendation "START where one core needs about 10 s" *is* the benchmark's 54. The runs below use
10 s per core at 54 bits.

### 21.2 Pace and jitter (V1: 72 h runs, statistics after hour 12, 2 seeds)

| START | miners (cores) | equilibrium level | pace s | CV of intervals | interval p10 / p50 / p90 s | level jitter (bits) | overshoot work | mints at the floor |
|---|---|---|---|---|---|---|---|---|
| 54 | 10 (17) | 67.4 | **106.5** | 0.92 | 24 / 72 / 216 | 0.68 | 15 % | 48 % |
| 54 | 100 (284) | 75.5 | **60.0** | 0.75 | 12 / 60 / 120 | 0.66 | 11 % | 0 % |
| 54 | 1 000 (4 009) | 83.1 | **59.9** | 0.74 | 12 / 60 / 114 | 0.57 | 3 % | 0 % |
| 54 | 10 000 (39 600) | 89.7 | **59.9** | 0.72 | 12 / 60 / 108 | 0.53 | 2 % | 0 % |
| 48 | 10 (17) | 67.4 | 60.0 | 0.74 | 12 / 60 / 120 | 0.54 | 7 % | 0 % |
| 48 | 100 … 10 000 | | 59.9–60.0 | 0.71–0.75 | | 0.52–0.63 | 2–7 % | 0 % |
| 60 | 10 (17) | 67.4 | 335 | 0.85 | 60 / 252 / 714 | 1.43 | 55 % | 89 % |
| 60 | 100 (284) | 75.5 | 86.8 | 0.87 | 12 / 60 / 174 | 1.47 | 41 % | 38 % |
| 60 | 1 000, 10 000 | | 59.8–59.9 | 0.72–0.77 | | 0.51–0.81 | 2–15 % | 0 % |

Whenever the floor does not bind, the controller holds 60 s to within 0.2 % for 17 to 39 600 cores; the
intervals are close to exponential (CV 0.7; one in ten is a single block, one in ten is two minutes or
more); the size actually minted wobbles by about half a bit. With 10 000 miners the level is still 2 bits
under equilibrium after 60 h because one-core miners need days per solve at 88 bits; the pace is on target
regardless.

Hashrate shocks (V4, START 54, shock at 24 h): ×10 hashrate → 45–48 s for one hour, 58 s for the next two,
then 60 s. Drop to 10 % or to 1 % with 1 000 miners → 61–70 s. With 100 miners the new equilibrium is below
the epoch floor (68–70 bits by then), so the pace is set by the floor, not the controller: after a drop to
10 %, 185 s in the first hour, then 65–95 s; after a drop to 1 % (about 3 cores left), 6–40 minutes.

### 21.3 START_BITS = 54

- It is the level one browser core breaks in about 10 s today, which is both the plan's criterion and, in
  hash terms, where the reference started.
- With 54, a network of ≥ 100 miners (≈ 280 cores, or eight laptop GPUs) keeps 60 s through epoch 10
  (16 376 tokens) and slows only mildly in epoch 11 (V5: 70 s). A 10-miner network (17–34 cores) falls
  behind from epoch 8 (≈ 2 000 tokens): 123 s after day 2, 237 s after day 9.
- With 60, a 100-miner network is already floor-bound in the first two days (74–87 s) and a 10-miner
  network mints every 4–12 minutes. Too high.
- With 48, even 17–30 cores keep 60 s until epoch 10–11, but the floor is then one to two seconds of one core at
  launch and never means anything.

Cores needed to hold 60 s **at the floor** of epoch `e` with START 54: `2^e / 6` — epoch 8: 43, epoch 10:
171, epoch 12: 683, epoch 14: 2 731 (one laptop GPU ≈ 35 cores in the benchmark). Below that the pace is
`60 s · (needed / available)`. This is the reference's rule (work doubles per epoch) and the only place
where START_BITS matters; the pace above the floor does not depend on it.

### 21.4 Launch and LAUNCH_BITS = START_BITS + 32

V2: miners pre-solve for 6 h before `MINT_START`, each at the size it solves in an hour, and keep everything.

| miners | launch level | first mint after | mints in hour 0–1 (target 60) | longest run of consecutive blocks | mints more than 6 bits under equilibrium, first 6 h |
|---|---|---|---|---|---|
| 1 000 | START + 0 | 0 min | 152 | 74 | 127 |
| 1 000 | START + 16 | 0 min | 91 | 7 | 51 |
| 1 000 | START + 24 | 0 min | 63 | 4 | 0 |
| 1 000 | **START + 32** | 4 min | 44 | 2 | 0 |
| 10 000 | START + 24 | 0 min | 78 | 5 | 93 |
| 10 000 | **START + 32** | 0 min | 61 | 3 | 0 |
| 10 | **START + 32** | 18 min | 18 | 1 | 0 |
| 100 | **START + 32** | 14 min | 29 | 1 | 0 |

Starting at the floor hands the first hundred-odd tokens (the cheapest, longest-earning ones) to whoever
holds the biggest pile of small solutions, at one per block. Starting 32 bits up turns the opening into a
descending auction in work: the level falls 15 bits per hour until the best prepared miner qualifies, then
the controller takes over. The cost is a quiet start for a small crowd (first mint after 14–18 minutes with
10–100 miners; at most about 80 minutes if nobody prepared anything).

### 21.5 Hoards and bursts (V3)

Closed form, `K` mints in `K` consecutive blocks (each block the level rises 0.25 − 0.05 bit):

| K | work per mint, relative to a normal mint | level rise at the end | duration |
|---|---|---|---|
| 4 | 1.0–1.3 | +1 bit | 0.8 min |
| 8 | 1.2–1.5 | +2 | 1.6 min |
| 16 | 1.7–2.0 | +4 | 3.2 min |
| 32 | 3.4–4.1 | +7 | 6.4 min |
| 64 | 17–21 | +13 | 12.8 min |
| 128 | 730–900 | +26 | 25.6 min |

Simulated at 24 h with 100 / 1 000 / 10 000 honest miners, the attacker winning every block it can enter:

- **Flat hoard** (32 solutions at the going size): they drip in as the level allows, 6–12 in ten minutes,
  19–28 in thirty, all 32 within hours. Honest miners lose about 30 slots over three hours. Pace and level
  are unchanged. The hoarder spent the normal work and only chose the timing.
- **Staircase hoard** (40 solutions rising 0.2 bit each, the cheapest set that lands in consecutive
  blocks): all 40 land in eight minutes at 6× the work per mint; the level rises 8 bits and honest miners
  wait it out — 67–69 s per mint for the following 90 minutes, then 60 s.

Bursts are therefore possible at a price and leave no lasting damage; a 20-minute block-out costs hundreds of
times the normal work per mint.

### 21.6 TOKEN outstanding at the pool opening (V8)

`sim/pregate_burn.py`, results in `sim/results/v8_pregate_burn.md`: the integer economy model run to mint
1016 under different burner behaviours; a "dump" is all outstanding TOKEN sold into the fresh pool.

| behaviour | TOKEN outstanding `S` | reserve ETH | `T` in pool | a full dump removes (gross) | price after, % of `LAUNCH_PRICE` |
|---|---|---|---|---|---|
| nobody burns | 0 | 1.537 | 307 321 | – | – |
| 5 % burn in their own epoch | 50 000 | 1.590 | 317 905 | 0.216 ETH (14 %) | 74.7 % |
| 10 % burn in their own epoch | 101 000 | 1.643 | 328 529 | 0.386 ETH (24 %) | 58.5 % |
| 25 % burn in their own epoch | 253 000 | 1.805 | 361 084 | 0.744 ETH (41 %) | 34.6 % |
| 50 % burn in their own epoch | 507 000 | 2.074 | 414 851 | 1.141 ETH (55 %) | 20.3 % |
| 90 % burn in their own epoch | 914 000 | 2.507 | 501 353 | 1.619 ETH (65 %) | 12.5 % |
| epochs 0–5 all burn in their own epoch | 504 000 | 5.114 | 1 022 796 | 1.688 ETH (33 %) | 44.9 % |
| everyone burns in their own epoch (maximum) | 1 015 000 | 5.114 | 1 022 796 | 2.547 ETH (50 %) | 25.2 % |
| 10 % of holders burn at the gate | 68 125 | 1.537 | 307 321 | 0.279 ETH (18 %) | 67.0 % |
| epoch 6 holders burn at the gate | 511 000 | 1.537 | 307 321 | 0.960 ETH (62 %) | 14.1 % |
| everyone holds, then all burn at the gate | 681 625 | 1.537 | 307 321 | 1.059 ETH (69 %) | 9.7 % |

Three facts follow. (1) Burning *before* the gate feeds the reserve, partly — 30 % of a burned token's rent
share goes to the hook, and all of a payment does only while no eligible token is alive at all — so the
pool grows with the overhang, but more slowly (1.54 → 2.07 → 2.51 ETH at 50 % and 90 % burned).
(2) The worst case for the pool is holding to the gate and burning then (mass early burning comes close): the holder
has collected all rent (0.0072–0.0141 ETH per token of epochs 0–5), the reserve got nothing extra, and 511
of the 512 epoch-6 tokens are worth 1000 TOKEN each at that moment. No rule about burning *before* the gate
touches that case. (3) For one token, burning in its own epoch instead of holding to the gate gives up the
rent and gains `1000 − (reward at the gate)` TOKEN; that only pays if TOKEN can be sold above **2.87 ×
`LAUNCH_PRICE`**, for every epoch 0–5 alike. One epoch of rent (0.0143 ETH in epoch 7) is 2.9 times the
0.005 ETH that 1000 TOKEN are worth at `LAUNCH_PRICE`.

### 21.7 Buyback queue across blocks and the per-block cap (V9)

`sim/buyback_queue.py`, results in `sim/results/v9_buyback_queue.md` (constant product, 5 % fee each way,
75 % of the trader's own fees join the queue).

Buying before a known queue `Q` is spent and selling afterwards, pool ETH `x`:

| `Q / x` | price move of the whole buyback | blocks at 1 % | best profit, share of `Q` |
|---|---|---|---|
| ≤ 5.26 % | ≤ 10.8 % | ≤ 11 | none (the round-trip fee is larger) |
| 8 % | 16.6 % | 16 | 7 % |
| 10 % | 21.0 % | 20 | 14 % |
| 20 % | 44.0 % | 37 | 37 % |
| 50 % | 125 % | 82 | 61 % |
| 100 % | 300 % | 140 | 73 % |

Mint income never builds such a queue: one mint adds 0.30 % of the pool's ETH at the start of epoch 7 and
less in every later epoch (the buyback's ETH stays in the pool, which quadruples per epoch), while the
price limit lets the buyback spend 0.499 % of the pool per block, five blocks per mint. The one large queue
is made by the launch fee: a buy of 1 ETH in the opening block leaves a queue of 0.375 ETH, 18 % of the
pool (3 ETH: 37 %); a second trader entering at the 5 % fee can take about a third (half) of it; the
opening buyer still ends 36 % (25 %) down.

The cap in ETH against the pool: 0.04 ETH is 2.6 % of the opening pool, 0.64 % one epoch later, 0.04 % in
epoch 10. Queue inflow from mints alone exceeds what a fixed cap can spend (cap × 7200 blocks per day) from
epoch 13 for 0.04 ETH (425 ETH per day against 288) and from epoch 11 for 0.0123 ETH (106 against 89); from
then on the queue grows without bound. A cap of 1/125 of the pool's ETH is never the bottleneck; that is
the rule now (section 15.6).

---

## 22. Threat model

| # | Attack | Handling |
|---|---|---|
| A1 | **Precomputation** (one table, many locks) | A curve per lock; with `a = −3` different `b` are non-isomorphic groups (5.1). Curves sharing a field share nothing a table can use. Isogeny transfer needs equal orders: infeasible |
| A2 | **Weak-curve grinding** (choose serial/counter/address to get an easy curve) | Prime order is proven on-chain (6); anomalous and low-embedding-degree curves rejected; no extra automorphisms possible; composite orders rejected with bases the miner cannot anticipate. Remaining variation between valid curves is `n` within ±2√p: nil |
| A3 | **Fake order / pseudoprime** | Section 6.1. `n` is forced to be the true order; bases are a hash of `n` |
| A4 | **Front-running, solution theft** | The lock is derived from `msg.sender`; the same calldata from another address is a different curve and fails (vector "stolen calldata"). No commit step needed |
| A5 | **Replay** | One mint per `(miner, serial)`; chain id and collection address are in the root |
| A6 | **Hoarding and bursts** | Solutions never expire by design. Each mint raises the level 0.25 bit; a burst pays an exponentially growing premium (21.5); one mint per block bounds the rate |
| A7 | **Griefing one-mint-per-block** (occupy blocks so others revert) | Same premium: each occupied block costs a valid lock at the rising level plus the mint price. Victims lose only a cheap revert and resubmit; their solutions stay valid. Miners should simulate before sending |
| A8 | **Epoch-boundary sniping** (price doubles; rent starts) | Timing has value and cannot be removed while solutions never expire; the burst premium applies. Accepted (plan decision) |
| A9 | **Sybil lottery at the floor** (cheap tickets, wait for relief) | Relief is at most 2 bits and only after 60 idle minutes; above the floor waiting buys 0.25 bit per minute for everybody equally |
| A10 | **Seed grinding / waiting for a rare character** | Section 13.5: impossible for ordinary miners. The 27-hour fallback is closed in v1.2 (a fallback token draws no trait, 16.2). The block builder case remains and is accepted: 22.1, R1 |
| A11 | **Forcing the fallback seed** | Fallback only after 8191 blocks by block arithmetic; a failed history read inside the window reverts |
| A12 | **Reentrancy on ETH flows** | `mint`, `claim`, `claimMany`, `burn`, `reveal`, `flushToHook`, `withdrawOwed`, `withdrawOwedTo` and the hook's public functions are non-reentrant (transient flag); state is final before any external call; tokens are minted without receiver callbacks; the hook's `receive()` makes no external call at all (v1.2); a failing hook transfer is deferred, a failing rent payment is credited to the owner (11.6), a failing withdrawal or project payout reverts only its own call. A re-entrant `PROJECT` cannot re-enter the hook's functions; it may trade in the pool while being paid, with the hook's state already final |
| A13 | **Rounding in rent** | All divisions floor in the contract's favour; invariant 11.5 with fuzz; dust stays |
| A14 | **Rent theft through transfer tricks** | Rent is keyed to the token, paid to the current owner, cursor updated before the transfer of ETH |
| A15 | **Unbounded TOKEN minting** | Only `Collection.burn` mints, at most 1000 per burned token, and the hook once at the opening (`launchMint`, enforced in the token); no minter list |
| A16 | **Liquidity or treasury withdrawal** | No such function exists in the mainnet contracts; `beforeRemoveLiquidity` reverts for everyone else and the hook has no code that removes or pokes (bytecode test); the reserve can only become liquidity, the queue can only be swapped and burned; the project share goes to a fixed address |
| A17 | **Pool hijack** (initialise the pool first at a bad price; other pools on the hook) | Nobody but the hook can initialise its key: before the hook has code the PoolManager rejects the address (`InvalidHookResponse`), afterwards `beforeInitialize` reverts; `openPool` is atomic and caller-independent; callbacks check the caller and the key. Tested on the mainnet fork |
| A18 | **Fee-on-buyback loop** | v4 skips hooks for the hook's own swaps; tested on the mainnet fork |
| A19 | **Sandwiching the buyback inside one block** | Per-block limits: 1 % price move from the block-start price and the cap of 1/125 of the pool's ETH at that price; the round-trip fee (10 %) exceeds the move. Fuzzed: a same-block sandwich and a pump-then-next-block round trip both lose at least 7.5 % of the stake. Across blocks see A26 |
| A20 | **Price manipulation before a buyback** (pump in block N so block N+1 buys high) | Costs the manipulator the fee both ways on the whole pump; the protocol's loss is bounded by the cap (1/125 of the pool's ETH at each block's start) × the pump per block; a pump raises the cap only from the next block on and only by the ETH left in the pool. The block-start anchor is the price before the block's first hook-touching swap |
| A21 | **Fee avoidance through another pool** | Anyone can create another TOKEN pool without our hook. Same as the reference; the locked liquidity and the buyback stay in ours. Accepted |
| A22 | **Misdeployment** (wrong predicted address, wrong table) | `Token` and `Collection` constructors cross-check every wiring immutable, that their counterparts have code, and the table's code hash; the hook checks its own flag bits. The hook itself cannot check `Token` and `Collection` (deployed later): see A29 |
| A23 | **Timestamp games by proposers** | Mainnet timestamps are fixed by the slot; a proposer cannot shift them |
| A24 | **Level beyond the table** | The floor is capped at `MAX_BITS`; a controller level above 256 bits simply waits for decay. Unreachable in practice |
| A25 | **TOKEN from burns sold into the fresh pool** (found by the market implementer) | `LAUNCH_PRICE` is fixed whatever amount burns have minted; the opening pool holds 1.54 ETH. Up to 1 015 000 TOKEN can exist at the opening; the worst case for the pool is 681 625 TOKEN burned *at* the gate, whose sale removes 69 % of the pool's ETH (section 21.6). Handling: accepted and documented (OD-a). The ETH is protocol-owned, nobody's deposit; early burning partly feeds the reserve and only pays above 2.87 × `LAUNCH_PRICE`; a dump in the opening block pays the 50 % fee, three quarters of which is spent on buyback. Closing burns before the gate would not touch the worst case |
| A26 | **Front-running a large public queue across blocks** (demonstrated by the market implementer) | Buy, hold through the buyback's 1 %-per-block purchases, sell. Profitable only when the queue exceeds 5.26 % of the pool's ETH; the gain is a fraction of the queue (section 21.7) and comes out of the buyback's own ETH. Mint income cannot build such a queue; the launch fee does, once. No long-run price reference exists (a TWAP would be new state and code). Accepted; this is what a rule-bound public buyback is |
| A27 | **Pool opening and gas** (market review M-1) | v1.1 tried the opening inside the threshold mint behind a 500 000 gas floor; under Glamsterdam pricing the opening costs about three times that, so the attempt could never succeed and burned up to 759k gas of a mint. Closed in v1.2 by removing the lazy opening: `receive()` is accounting only, `openPool()` is the only way, permissionless and all-or-nothing in gas, and no constant depends on a gas amount (20.1). Whoever opens chooses the opening second, but the 50 % fee of the opening block is caller-independent and a buyer in it ends 18–50 % down even after the buyback (21.7). Nobody can prevent the opening (anyone can call) and delaying it only deepens the pool (15.2) |
| A28 | **A buyback that blocks a swap** (found by fuzzing) | In `afterSwap` the PoolManager may not hold the TOKEN the buyback bought, or a stale `sync` makes the native settle revert. The in-swap buyback is a self-call in `try`; a failure is undone and skipped (15.6) |
| A29 | **Lying or broken collection address** | The hook trusts `COLLECTION` for one number (`totalMinted()` in `openPool`) and the token trusts it as unlimited minter. A reverting collection only delays the opening; after the opening the hook never calls it. The defence is deployment: section 27 and the constructor cross-checks of `Token` and `Collection` |
| A30 | **Uniswap protocol fee** | Governance can add up to 0.1 % per direction on any pool, also on buyback swaps. Nothing breaks. Not preventable |
| A31 | **Fee on a partial fill** | Exact-ETH swaps stopped by the swapper's own price limit still pay the fee on the specified amount (15.5). Documented for integrators |
| A32 | **Stuck value** | ETH reaching the hook outside `_fund`, ERC-20s sent to either contract, `donate()` to the pool: all stay for ever. No sweep on mainnet by design. ETH attached to the payable ERC-721 functions is refused since v1.2 (`WrongPayment`, 11.5) |
| A33 | **Dust queue** | No minimum budget: 1 wei in the queue makes the next eligible swap carry a buyback (+80–135k gas for that swapper). Costs the griefer gas each block; a minimum would be a new frozen number. Accepted |
| A34 | **Testnet variant on mainnet** | `TestnetCollection` and `TestnetHook` revert in the constructor on chain id 1; the mainnet bytecode contains no sweep selector (checklist 27.5) |
| A35 | **Fixed cap against a growing pool** | A constant cap would shrink relative to the pool (0.04 ETH: 2.6 % at the opening, 0.04 % in epoch 10) and from epoch 13 could not spend even the mint income (21.7). Closed by OD-b: the cap is 1/125 of the pool's ETH at the block-start price and grows with the pool |
| A36 | **Forcing a deferral by gas limit** | Not possible (11.4) |
| A37 | **Owner that cannot receive ETH** (core review L-3) | In v1.1 such an owner could not `claim` or `burn`, and one such token blocked a `claimMany` batch. Closed in v1.2: the rent is credited (`owed`) and withdrawn later by the same address, to itself or to an address it names (11.6); invariant 11.5 counts the credits |
| A38 | **Selecting a lock by its fallback draw** (core review L-1) | Closed in v1.2: a fallback reveal draws nothing (16.2) |
| A39 | **Front-running the hook's CREATE2 transaction** (market review L-2) | Fails closed: the identical hook appears at the planned address, the deployer's own transaction fails, the script stops and a new plan is made (27.4). Costs one transaction; cannot produce a wrong wiring. Mainnet: send through a private endpoint |

### 22.1 Accepted risks (owner decisions after the reviews)

These three findings are **accepted as they are**; no code was changed for them. The numbers are the
reviewers' (`docs/AUDIT_CORE.txt`, `docs/AUDIT_MARKET.txt`), reproduced by the tests named.

- **R1 — The builder of block `B + 1` chooses the seed of a token minted in block `B`** (core M-1; art and
  rarity only, no ETH at risk). `seed = H(TAG_SEED, commit, blockhash(B + 1))`; the commit is public once
  the mint is in the mempool, and the builder of the next block can vary its header and recompute until the
  result suits. Spectrum is 327 / 65 536 = 0.5 %, so about 200 header variants are enough (the PoC needed
  231 candidate hashes: `test_audit_poc_blockBuilderChoosesRarestTier`); a chosen value in all seven slots
  is a few thousand tries. Two or three builders build most mainnet blocks, so a miner who is a builder, or
  pays one, can pick the rarest tier for every token they mint while every other miner gets 0.5 %; the same
  party can deny a rare outcome to somebody else's token. There is no cheap complete fix with `BLOCKHASH`
  (hashing several later blocks does not help: the builder of the last one still chooses). Consequence for
  wording: the site and the miner documentation MUST NOT call the seed "unpredictable" or the tiers "fair"
  without this qualification. Rarity is decoration; nothing in the economy reads it.
- **R2 — A large buyback queue can be captured across blocks** (market L-1; threat A26). Inside one block
  the two limits hold: a buy / buyback / sell sandwich lost at least 7 % of the stake in 1 000 fuzz runs
  (stakes 0.001–50 ETH, queues 0.01–100 ETH; `testFuzz_audit_buyback_sameBlockSandwichLoses`). Across
  blocks the buyback follows whatever price each block starts at: with a 6 ETH pool, a 0.06 ETH queue (1 %)
  and a 3 ETH stake over 20 blocks the attacker loses 0.203 ETH; with a 3 ETH queue (50 %) and the same
  stake over 200 blocks the attacker gains 1.444 ETH, 48 % of the queue
  (`test_audit_buyback_crossBlockPump_quantified`). The gain comes out of the queue — ETH that was meant to
  be burned into price — never out of a user's balance. With the 50 % opening fee, 4 ETH of buys in the
  first minute queue 1.5 ETH against a 1.54 ETH pool, so "queue > 5.26 % of the pool" is the normal state
  right after the opening. Consequence for wording: the queue MUST NOT be described as guaranteed price
  support.
- **R3 — Payers that forward only the 2 300-gas stipend cannot pay the hook** (market L-4). The hook is the
  ERC-2981 royalty receiver and its `receive()` writes two storage slots and emits an event. A marketplace
  or splitter that pays with Solidity `transfer` / `send` reverts there; depending on the payer the sale
  fails or the royalty is skipped. Payers using `call` (Seaport and similar) work, and so do WETH royalties
  through `unwrapRoyalties()`: the real WETH9 `withdraw`, itself a 2 300-gas transfer, is fine because
  `receive()` returns at once for WETH (`test_audit_receive_needsMoreThanTheStipend`,
  `test_audit_fork_unwrapRoyalties_realWeth_2300Stipend`). Rule for integrators: **royalties must be sent
  with `call` or as WETH.**

Out of scope here: the renderer's art data; marketplace behaviour; an external audit (the plan requires one
before mainnet).

---

## 23. Levels above 128 bits

The scheme is size-independent; the table and all arithmetic go to 256 bits. What must hold:

1. **Arithmetic widths.** `mulmod`/`addmod` are exact for any `p < 2^256`. The Hasse test is written so
   that nothing overflows (6.2). For the committed table no valid order exceeds its level's bit length or
   2²⁵⁶. Checked by vectors at 128, 160, 192, 255 and 256 bits.
2. **Order proof strength.** The primality test is the same; its worst-case bound (`2^−32` per composite
   tried) stops covering the cost argument by itself around 130 bits, where the argument rests on the
   rarity of bad composites instead (6.1). At those sizes a break of the puzzle is not a practical concern
   in any case.
3. **Miner.** Finding a prime-order curve stays a vanishing part of the work at every size (`2^(b/4)`
   against `2^(b/2)`: `10^−8` of the solve at 128 bits), but the browser engine's baby-step giant-step
   counter has limits: with its 32 MB table one lock's search takes 0.23 s at 64 bits, 4.4 s at 80, 33 s at
   88 and 13.7 minutes at 96 on one thread; it is practical to about 96 bits and refuses `p ≥ 2^128`
   outright. Above that a kangaroo walk or SEA point counting is needed; the WebGPU path is limited to
   192-bit fields.
   **Can the controller require such levels?** Only through sustained computing power or very late epochs:
   holding 60 s at level `L` needs about `2^((L−54)/2) / 6` cores — 44 000 at 90 bits, 350 000 at 96 (about
   10 000 laptop GPUs), 1.4 million at 100, 2.3·10¹⁰ at 128 — and the floor alone reaches 96 bits in epoch
   21 (16.8 million tokens, 32 years at one mint per minute). If it happens the contracts work unchanged;
   locks of that size are far beyond browser solving in any case (a 96-bit solve is about 240 core-days),
   so miners at those levels run native tooling, for which the order search (still under one hour per lock
   up to roughly 104 bits with the same method, minutes with SEA) is not the obstacle. The browser miner
   MUST refuse such levels with a clear message rather than start a search it cannot finish.
4. **Gas** grows linearly: ≈ 0.43M at 128 bits, ≈ 0.65M at 256.
5. **Meaning.** A 128-bit lock is `2^64` work, a 256-bit lock is the strength of real-world curves. The
   controller would only reach these sizes if that much computing power showed up, which is the "canary"
   reading of the level.

Nothing in the contracts needs to change for high levels; only the miner's point-counting method does.

---

## 24. Deviations

### From the original plan

| Plan | Here | Reason |
|---|---|---|
| One fixed curve per level (217 curves) | A curve per lock; only the 217 primes survive | owner decision 1; A5 Q4: a precomputing miner with 5 % of the hash takes 68–99 % of mints on fixed curves |
| Retarget every 8 mints (+4 / −2), streak penalties per network and per address | One controller, ±0.25 bit, section 9 | owner decision 2; A5 Q1/Q3 |
| Idle failsafe: after 60 min the floor may be pierced by one epoch (a step) | Same size and delay, as a continuous ramp | fits the controller; no jump |
| Seed = keccak(solution, prevrandao of the mint block) | Seed from the next block's hash, lazily revealed | owner decision 4 |
| Lock derived from the address alone | Also chain id, collection, level, serial, counter | replay protection; more than one mint per address; prime-order search |
| START_BITS from A3/A5 | 54, plus a separate `LAUNCH_BITS` and `MINT_START` | section 21 |
| Owner-less operation not stated | No owner anywhere; everything immutable | owner decision 3 |
| Renderer as part of the core task | Interface only; immutable address | owner decision 6 |

### From the reference rules

| Reference | Here | Reason |
|---|---|---|
| Hash PoW chained to the previous mint and a recent block; solutions die at every mint | ECDLP locks that never expire | plan |
| Wall after id 16 376 | None | plan |
| 30 s target, owner-settable pace | 60 s, fixed | plan; decision 3 |
| Owner can change fee, shift, cap, project share, renderer, royalty; withdraw queue and liquidity; add minters | None of these functions exist; live values frozen | decision 3 |
| Pool created and funded by the owner (5 ETH, 1 000 000 TOKEN genesis supply) | `openPool()`: anyone, once, from the launch reserve (75 % of pre-gate hook income, about 1.54 ETH) and `T = reserve / LAUNCH_PRICE` TOKEN minted then; same opening price | owner decision after v1: no deployer ETH, no genesis supply |
| Hook income before the gate queued for buyback | 25 % project share, 75 % launch reserve | same decision |
| Launch fee decay over 600 s | 60 s | owner decision after v1 |
| Buyback cap set and changed by the owner | A fixed share of the pool: 1/125 of its ETH at the block-start price (OD-b), no setter | no owner |
| Claim and burn: owner only (operators unknown) | Owner or approved; proceeds always to the owner | marketplace and vault compatibility; author's choice |
| `claimMany` behaviour on empty tokens unknown | Skips them, reverts only if the total is zero | author's choice |
| Rent when no eligible token is alive: unknown | Whole payment to the hook | author's choice (A5 suggestion) |
| Fee rounding on buys and exact-output swaps unknown | Section 15.5 | author's choice |
| `epochPriceCeilingSqrt`, `posFloorSqrt` views | Omitted | informational in the reference; no effect observed |
| Staking, status tiers, one-of-ones | Omitted | plan |
| Streak counters in the mint event | Omitted | no streaks |
| L2 block numbers (`ArbSys`) for the one-per-block rule and the anchor | `block.number` | mainnet |

### From SPEC v1 (this revision)

| v1 | v1.1 | Reason |
|---|---|---|
| `launch{value: LAUNCH_ETH}()`, `GENESIS_SUPPLY` minted to the hook | `openPool()`, launch reserve, `Token.launchMint` once | owner decision |
| Hook `receive()` makes no external calls | One guarded self-call: the lazy opening, behind a gas floor | owner allowed a lazy opening "if safe"; both contract implementers flagged it; ruled in `SPEC_CHANGES.txt` C-1 / I-5 |
| `tradingSince = mintedAt(1016)`, latched at the first swap; hook reads the collection in swaps | `tradingSince` = time of `openPool`; one collection read, in `openPool` only | follows from the opening; removes the collection from the trading path |
| A failing buyback reverts the swap around it | In-swap buyback skipped on failure | found by fuzzing (I-2); OD-c |
| "Buying ahead of a buyback and selling after it always loses" | True within one block only | I-3; A26 |
| `beforeInitialize` / `beforeAddLiquidity` admit the hook | They refuse every call that reaches them | v4 never calls a hook for its own actions (I-8) |
| `claim` / `burn` of a missing token: `NotOwnerOrApproved` / library error | `NoSuchToken` | C-6 |
| Zero `BLOCKHASH` hashed into the seed | Treated as unreadable | C-5 |
| Mint record fields 64 / 64 / 16 bits wide | Getters unchanged; storage may be 40 / 40 / 14 bits | C-2 |
| Constructor checks of `Collection` | Also: renderer, token and hook have code; `Hook.TOKEN() == token` | C-8 |
| `primes.bin` written by `curves/generate.py` | Written by `contracts/core/tools/gen_primes.py`; the hash is the rule | C-18 |
| Gas estimates | Measured values, 3–8 % higher | C-4 |
| Progress persisted by `root` | Job keyed by `(chainId, collection, miner, level, serial)`, points by `root` | N-2 |
| No testnet rules | Sections 27 and 28 | owner decision |

### From SPEC v1.1 (v1.2, after the security reviews)

| v1.1 | v1.2 | Reason |
|---|---|---|
| Hook `receive()` tries `openPool()` when the collection pushes with ≥ `OPEN_GAS_FLOOR` gas | `receive()` is accounting only; `openPool()` is the only way; `OPEN_GAS_FLOOR` removed | market M-1 |
| ETH after the gate: could open the pool in the same push | Treated as before the gate (25 / 75 into project share and reserve) until `openPool()` | follows from the removal; most conservative |
| A fallback reveal draws traits from the fallback seed | It draws nothing: base value in every slot | core L-1 |
| `approve` / `transferFrom` / `safeTransferFrom` accept ETH (lost) | Revert `WrongPayment` with value | core L-2 |
| `claim` / `claimMany` / `burn` revert `TransferFailed` when the owner refuses ETH | Credit ledger (`owed`, `withdrawOwed`, `withdrawOwedTo`) | core L-3 |
| Miner adds 600 000 gas near the gate | Withdrawn | market M-1 |
| `MINT_START` defaults to now + 1 h on every chain | Required on chain id 1 | market L-3 |
| Checklist 27.5 only on the simulation | Also against chain state after the broadcast (`verify()`) | market L-3, I-6 |

---

## 25. Not verified

Verified since v1 (removed from this list): Uniswap v4 behaviour used in section 15 — taking ETH inside both
swap callbacks, a nested swap in `afterSwap`, the delta signs, blocking liquidity removal and the poke,
`noSelfCall` for `initialize` / `modifyLiquidity` / `swap`, pool-hijack attempts — all executed against the
real mainnet PoolManager on a fork (69 tests, as reported by the market implementer; not re-run for this
revision), whose code was shown to equal v4-core `v4.0.0`. The mainnet
WETH address was exercised by `unwrapRoyalties()` on the fork. Collection gas is measured.

Still not verified:

- **The real contracts together: verified since v1.1** (`contracts/integration`): `Collection`, `Token` and
  `Hook` are deployed together by the deployment library itself, minted to 1016 and beyond with real locks,
  and the pool is opened with `openPool()`, on a local chain and on forks of mainnet and Sepolia. The gas
  figures of section 20.1 are measured there.
- **Glamsterdam gas rules.** Forge executes the current mainnet rules. The repriced figures quoted in
  sections 15.3 and 20.1 are the market reviewer's (simulation and Sepolia), not re-measured here. v1.2
  removes every dependence of the contracts on them.
- **Deployment procedure** of section 27: executed by `contracts/integration` on a local chain, broadcast
  to Sepolia with the testnet variants (`verify()` passed), and rehearsed on a local fork of mainnet with
  the real PoolManager and WETH (dry run, broadcast, `verify()`, the front-run failure and its recovery;
  `docs/MAINNET_RUNBOOK.txt`); never sent to mainnet. Sending through a private transaction endpoint has
  not been rehearsed. The Sepolia PoolManager and WETH addresses were read from the Uniswap deployments pages
  on 2026-12-11 and exercised on the fork (27.6).
- **Uniswap's Universal Router / V4Router and Quoter** against this hook (tests use a minimal router).
  Exact-output quoting with hook deltas must be checked with the router the site uses before launch.
- **Owner decisions OD-a, OD-b, OD-c** rest on closed-form models (`sim/pregate_burn.py`,
  `sim/buyback_queue.py`: constant product, no gas, no competing traders, 60 s per mint), not on fork
  tests, except the single-block sandwich bounds and one cross-block example, which the market tests cover.
  The pool-relative cap of OD-b is implemented and tested (local, mainnet fork, Sepolia fork); the
  cross-block exposure (A26) is accepted, not removed.
- **EIP-2935** (address, 8191-block window, revert out of range) and **EIP-7883** (`MODEXP` price) were read
  from eips.ethereum.org on 2026-12-11; that they are active on mainnet and Sepolia is assumed from the fork
  schedule, not checked on-chain. `contracts/core` is compiled for `osaka`; the target chain must run
  Fusaka.
- **Gas at 80 bits and above** is a probe that skips `k·G == P` (section 20.1).
- **Number-theory statements** in 6.1 (density of strong pseudoprimes, the 13-base bound, curve-order
  statistics) are quoted from the literature from memory, not re-derived. The measured counter counts
  (section 18) agree with the `1.575·b` estimate.
- **Hardware calibration** rests on one Apple M6 machine (`miner/BENCHMARK.md`): 54 bits ≈ 7 s mean on one
  quiet core, 8–11 s under load. No Windows, Android or older hardware was measured. WebGPU numbers are
  from one GPU.
- **Order search above 96 bits** is not practical in the browser engine and is refused from 128 bits
  (section 23).
- **Simulation** limits of the A5 report apply (always-online miners, no demand or gas model, 2–3 seeds,
  runs of 2–14 days). The launch runs assume a particular pre-solving behaviour.
- **Reference unknowns** (rules of the reference project that could not be read from its deployed
  contracts) remain unknown; each one touching this design is resolved explicitly in section 24.
- The 217 primes were re-read from `curves/table.json`; the full independent re-verification of that table
  (`verify.py --minimal` above 80 bits) was not completed by its author. On 2026-12-12 it was run for
  levels 81–90, 128, 160 and 247 only (all pass); levels 91–127, 129–159, 161–246 and 248–256 remain
  un-recounted, and the full run (about 13 CPU-hours) is a pre-launch gate of `docs/MAINNET_RUNBOOK.txt`.
  Only primality and shape of `p` matter now, and those are checked for all 217 levels by the fast path
  and by a contract test.
- **The renderer** (section 16) is compared with its JS reference byte for byte, and its SVG was rasterised
  with headless Chrome only. How marketplaces and wallets rasterise it (fonts, the one blur filter of the
  Glow effect) was not checked on any of them; it has had no external review.
- **The miner's own figures** quoted in sections 18 and 23 (order-search times, the 7 s figure) are taken
  from `miner/SPEC_ISSUES.txt` and `miner/BENCHMARK.md` as reported; they were not re-run for this revision.
- `sim/lock_reference.py` answers `isPrime(2)` and `isPrime(3)` with false, the contract with true
  (section 6); unreachable from `mint`, left as is.

---

## 26. Open points for the owner

Decided since v1 and written into this file as rules: no deployer ETH and no genesis supply; 25 / 75 split
before the gate; gate at 1016; `LAUNCH_PRICE` = 0.000005 ETH; launch fee 50 % → 5 % over 60 s; testnets
first with sweepable variants, mainnet ownerless; art direction "Stipple" (since replaced by "Terminal",
section 16).

The three decisions analysed in `docs/SPEC_CHANGES.txt` (section "Owner decisions needed") are made. All
are **final** and are the rules of this file:

- **OD-a** TOKEN minted by burns before the opening (section 12, threat A25): accepted as it is. Burning is
  allowed from the first epoch.
- **OD-b** the buyback cap (section 15.6, threats A26, A35): option C. The fixed cap (0.04 ETH, immutable
  `CAP_PER_BLOCK`) is replaced by 1/125 of the pool's ETH depth, computed from the hook's liquidity and the
  block-start price at buyback time; constant ratio `CAP_DIVISOR = 125`, no setter. The 1 % price limit
  stays. The cross-block case is accepted.
- **OD-c** the in-swap buyback is skipped (try/catch inside `afterSwap`) instead of reverting the swap
  (section 15.6): accepted.
- **Names** (section 3.4): project PQuantum, domain pquantum.xyz; ERC-20 `PQuantum` / `PQ`; ERC-721
  `PQuantum` / `PQUANTUM`.

Still open from v1:

1. **Seed source and block builders.** The hash of the block after the mint can be ground by that block's
   builder, so a miner who is or pays a builder can choose traits (13.5). *Recommendation:* keep the block
   hash. The approved art has one tier at 0.5 % (Spectrum, section 16.2), the obvious target for a builder;
   whether that is valuable enough to matter is the owner's call before mainnet.
2. **Deployment parameters:** `PROJECT` address (a multisig; it can never be changed and must be able to
   receive ETH), `MINT_START` (the owner chooses it and announces it together with the addresses; it only has
   to lie in the future when the contracts are deployed). (Names and
   symbols are decided: section 3.4.)
3. **START_BITS = 54 and LAUNCH_BITS = 86.** Both rest on one machine's benchmark and on simulated crowds
   (21.3, 21.4). The miner measured 7 s mean for 54 bits on one quiet M6 core, the low end of the 8–11 s
   assumed. *Recommendation:* 54 and 86; before locking, run the miner benchmark on two or three ordinary
   devices and move START by ±2 if "one core, about 10 s" is off.
4. **Frozen economy numbers:** trade fee 5 %, project share 25 %, buyback shift 1 % per block. Final unless
   the owner says otherwise before mainnet.
5. **Immutable renderer.** Written for the approved "Terminal" art (section 16). "JS and Solidity output
   identical on a large seed set" is met in the tests (864 vectors) and is checked again on the deployed
   contract by the deploy script. Still the owner's to decide: the description text and whether
   `contractURI` should carry an image or a link (it has neither).
6. **Idle relief** (two bits after an idle hour): kept.
7. **Mint cost** about 0.33–0.37M gas at the expected levels (measured): accepted.
8. *Optional, not recommended for v1.1:* a minimum budget for the in-swap buyback (threat A33).

---

## 27. Deployment procedure

This procedure is implemented in `contracts/integration` (`src/Deployer.sol`, `script/Deploy.s.sol`): one
script for a local anvil, Sepolia and mainnet, with a dry-run mode. It has been executed on a local chain,
broadcast to Sepolia (`contracts/integration/deployments/11155111.json`, `verify()` passed) and rehearsed
against local forks of mainnet; it has never been sent to mainnet. `docs/INTEGRATION_REPORT.txt` has the
commands for the test networks, `docs/MAINNET_RUNBOOK.txt` the checklist for the mainnet deployment.

### 27.1 Before any deployment

1. A Foundry project (`contracts/integration`) that does **not** recompile the contracts: it
   loads the creation code from `contracts/core/out` and `contracts/market/out` (`vm.getCode`). The two
   projects use different compilers on purpose (`core`: solc 0.8.35, osaka, 200 runs; `market`: solc 0.8.26,
   cancun, 44 444 444 runs, the settings of v4-core) and must stay that way; the artifacts used for the
   deployment are the ones the tests ran on. Record the commit and the `keccak256` of each creation code.
2. An integration test in that project with the three real contracts: deploy as below on a fork, mint to
   1016 with real locks solved by the project's miner at the levels the collection demands
   (`START_BITS = LAUNCH_BITS = 40`, so 40 to 50 bits), check the reserve to the wei (1.536606 ETH without
   burns), that no mint opens the pool at any gas limit, `openPool()` right after the gate and after
   several more mints and burns, a burn before and after the opening, a swap of each kind, a buyback, `withdrawProject`. (Done: 21 scenarios on
   each of four layers plus invariants. A deferred hook share cannot be produced with the real hook, whose
   `receive()` never reverts; `flushToHook` after a forced deferral is tested in `contracts/core` with a
   failing hook double.)
3. The renderer is final: `Renderer` of `contracts/core` (section 16), on mainnet and on testnets alike. The
   placeholder renderer exists only for a testnet run that asks for it explicitly (section 28.1).

### 27.2 How the contracts learn each other's addresses

There is no owner and no setter, so every address is an immutable set in a constructor, and the three
contracts form a cycle. Both implementations resolve it the same way, and this is the rule:

- `Hook` is deployed **first**, with the *predicted* addresses of `Token` and `Collection` as constructor
  arguments. It cannot check them (they have no code yet); it checks only its own flag bits.
- `Token` is deployed second with the real hook address and the predicted collection address. Its
  constructor reverts `BadDeployment` unless the hook has code, `Hook.TOKEN() == address(this)` and
  `Hook.COLLECTION() == collection`.
- `Collection` is deployed last with the real token and hook addresses. Its constructor reverts
  `BadDeployment` unless `Hook.COLLECTION() == address(this)`, `Hook.TOKEN() == token`,
  `Token.COLLECTION() == address(this)`, `Token.HOOK() == hook`, renderer, token and hook have code,
  `PRIMES.codehash == PRIMES_CODEHASH`, `MIN_BITS ≤ START_BITS ≤ LAUNCH_BITS ≤ MAX_BITS` and
  `MINT_START ≥ block.timestamp`.

The predicted addresses are the `CREATE` addresses of the deployer account `D` at the nonces it will have
when it deploys `Token` and `Collection`: `address = keccak256(rlp([D, nonce]))[12:]`. The hook's address
depends on its init code (which contains the two predictions) and a salt, but the predictions depend only on
`D` and nonces, so there is no circular dependency. A wrong prediction cannot produce a half-wired system:
the `Token` or the `Collection` constructor reverts.

### 27.3 Order of transactions

`D` is a fresh account used for nothing else, with nonce `N` (0 for a new account). No other transaction
may be sent from `D` until step 7 is mined; every transaction below is sent only after the previous one is
mined and checked.

| # | Nonce | Transaction | Check before continuing |
|---|---|---|---|
| 1 | `N` | `CREATE` **Primes**: init code `0x611b2180600a5f395ff3 ‖ 0x00 ‖ primes.bin` (any init code whose runtime is exactly `0x00 ‖ primes.bin` will do) | `extcodehash == PRIMES_CODEHASH`, code length 6945 |
| 2 | `N+1` | `CREATE` **Renderer**`(primes)` (one contract; no data contract) | runtime code equals the artifact; `PRIMES()` has `PRIMES_CODEHASH`; `contractURI()` and `tokenURI` of the sample vectors of `contracts/core/test/fixtures/renderer.json` (15 tokens: sealed, revealed, every tier) equal the JS reference (SHA-256 of the whole URI) |
| 3 | — | off-chain: `tokenPred = CREATE(D, N+3)`, `collectionPred = CREATE(D, N+4)`; build the hook init code `creationCode ‖ abi.encode(POOL_MANAGER, tokenPred, collectionPred, WETH, PROJECT)` (for `TestnetHook`: the same followed by `SWEEPER`); mine the salt (27.4) | the mined address has `addr & 0x3FFF == 0x2ACC` |
| 4 | `N+2` | call the CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C` with calldata `salt ‖ initCode` → **Hook** | code at the mined address; `Hook.TOKEN() == tokenPred`, `Hook.COLLECTION() == collectionPred`, `PROJECT`, `WETH`, `POOL_MANAGER`, `CAP_DIVISOR == 125`, `LAUNCH_PRICE`, `INIT_SQRT_PRICE_X96 == 0x1bf36ae31d6e461e24ca4ec9691` |
| 5 | `N+3` | `CREATE` **Token**`("PQuantum", "PQ", hook, collectionPred)` | deployed address `== tokenPred`; `totalSupply() == 0`; `launchMinted() == false` |
| 6 | `N+4` | `CREATE` **Collection**`("PQuantum", "PQUANTUM", primes, renderer, token, hook, START_BITS, LAUNCH_BITS, MINT_START)` (for `TestnetCollection`: the same followed by `SWEEPER`) | deployed address `== collectionPred` |
| 7 | — | post-deployment checklist (27.5) | |

There is no step after 6: no `launch`, no ETH from the deployer, no ownership to renounce. Minting opens at
`MINT_START`; the pool opens when token 1016 exists and anyone has called `openPool()`.

**`MINT_START` (v1.2).** On chain id 1 the script refuses to run unless `MINT_START` is set explicitly (a
unix time) and refuses `MINT_START_DELAY`; there is no default. A silent "now + 1 h" would be wrong for a
launch, and if the broadcast were delayed past it the `Collection` constructor would revert after `Hook`
and `Token` had been paid for. The value must be later than the time of the block the script runs on (a past
value would open minting at once; the `Collection` constructor refuses it too). Nothing else is required of
it: the owner chooses `MINT_START` and announces it together with the addresses (26.2).
On Sepolia and anvil the default stays now + `MINT_START_DELAY` (3600 s).

If any transaction fails or is replaced, **stop**: the nonces no longer match the predictions. Start again
from step 3 with the new nonces (Primes and Renderer can be reused). An abandoned hook is inert — its
`COLLECTION` address has no code, so `openPool()` reverts for ever — as long as nobody sends it ETH and the
deployer never creates another contract at the abandoned predicted addresses; with a single-purpose account
and this order that cannot happen by accident.

### 27.4 Mining the hook salt

A v4 hook's permissions are the low 14 bits of its address; this hook needs exactly `0x2ACC` and its
constructor reverts otherwise. The address is
`keccak256(0xff ‖ 0x4e59…956C ‖ salt ‖ keccak256(initCode))[12:]`. The search tries salts 0, 1, 2, … and
takes the first match (about 16 000 tries expected, deterministic, a few seconds):

```
cd contracts/market
# Hook (mainnet)
forge script script/MineSalt.s.sol \
  --sig "run(address,address,address,address,address)" \
  <POOL_MANAGER> <tokenPred> <collectionPred> <WETH> <PROJECT>
# TestnetHook
forge script script/MineSalt.s.sol \
  --sig "runTestnet(address,address,address,address,address,address)" \
  <POOL_MANAGER> <tokenPred> <collectionPred> <WETH> <PROJECT> <SWEEPER>
```

It prints the hook address, the salt and the init-code hash; it sends nothing and needs no key. The init
code contains the constructor arguments and the compiler output, so **the salt must be mined again whenever
any argument, the deployer nonce plan, or the compiled bytecode changes**. The deploy script of
`contracts/integration` runs the same search itself, on the init code it is about to send, so the two can
never disagree; `MineSalt.s.sol` remains for checking a salt by hand.

**Front-running the hook transaction (fails closed; market review L-2).** The salt is not secret and
`salt ‖ initCode` sent to the public factory is visible in the mempool. Whoever sends the same calldata
first deploys the identical hook at the planned address — harmless for the wiring, since the address commits
to the init code and so to every constructor argument. But the deployer's own transaction then hits a
CREATE2 collision and fails, consuming the gas given to it (on Sepolia the hook transaction carried a
47.5–50.3 M gas limit: up to about 0.05 ETH per gwei for the deployer, about 0.032 ETH per gwei for the
griefer), forge stops, and a re-run is refused with "plan: the hook address already has code". Nothing
half-wired can result: `Token` and `Collection` are simply not deployed. Recovery: run the script again with
`PRIMES` and `RENDERER` set to the contracts already deployed; the new nonces give new predicted addresses,
a new salt and a new hook address; the front-run hook stays behind, inert for ever (its `COLLECTION` has no
code, so `openPool()` can never succeed). To avoid it on mainnet, send the deployment through a private
transaction endpoint and keep `--slow`. The script prints this note before it broadcasts
(`test_audit_deploy_frontRunHookCreate2`).

### 27.5 Post-deployment checklist

Every line must pass before the addresses are published. Points 1 to 6, 8 and 9 are assertions of the
deploy script (`Deployer._checklist`). They are run **twice** (v1.2):

- **Before the broadcast**, on the simulated deployment, in the strict form below, so a deployment that
  would fail the checklist is never sent.
- **After the broadcast**, against chain state:
  `forge script script/Deploy.s.sol --sig "verify()" --rpc-url <url>` (no key, no `--broadcast`). It reads
  `deployments/<chain id>.json`, and `Deployer._verifyDeployed` checks that every address has code; that
  the hook is at the CREATE2 address of the init code rebuilt from this checkout's artifact and the
  manifest's arguments and salt (so the hook on chain is that artifact with those arguments, whoever sent
  it); that the creation-code hashes of the manifest are those of this checkout; that `Token` and
  `Collection` are the `CREATE` addresses of the deployer at the planned nonces; and then the whole
  checklist on the deployed contracts. On success it writes `deployments/<chain id>.verified.json`. Two
  points are relaxed on chain, because anyone can act between the broadcast and the verification: point 6
  requires consistent books (`queue() == 0`, balance ≥ reserve + project share, no fees, nothing spent or
  burned) instead of empty ones — 1 wei sent to the hook must not fail an honest verification — and the
  "nothing minted yet" lines of points 5 and 6 and the dry run of point 9 apply only while `MINT_START` is
  still ahead. **The addresses are published only after `verify()` has passed.**

The explorer verification of point 1 and point 7 are done by hand.

1. **Code.** Runtime code hash of `Primes`, `Renderer`, `Hook`, `Token`, `Collection` equals the hash
   computed from the recorded artifacts (immutables substituted). The renderer is also compared with the JS
   reference again (as in 27.3 step 2); the ownerless contracts are refused with anything but the real
   renderer. Sources verified on the block explorer
   with the exact compiler settings of each project.
2. **No admin surface (mainnet).** The runtime code of `Hook` and `Collection` does not contain the
   selectors of `sweep()` or `SWEEPER()`; `Hook` contains none of the reference's owner selectors.
3. **Wiring.** `Hook.TOKEN/COLLECTION/POOL_MANAGER/WETH/PROJECT`, `Token.HOOK/COLLECTION`,
   `Collection.HOOK/TOKEN/PRIMES/RENDERER` all hold the intended addresses; `uint160(hook) & 0x3FFF ==
   0x2ACC`; `royaltyInfo(1, 10000) == (hook, 500)`.
4. **External addresses.** `POOL_MANAGER` and `WETH` have code and are the addresses published by Uniswap
   and for WETH9 on that chain, re-read on the day; on mainnet the PoolManager code hash equals the one the
   fork tests pinned. The EIP-2935 history contract has code.
5. **Parameters.** `START_BITS`, `LAUNCH_BITS`, `MINT_START`; `levelState() == (240·LAUNCH_BITS, MINT_START,
   0)`; `mintPrice() == 0.000069 ETH`; `totalMinted() == 0`; `primeOf(40)`, `primeOf(54) ==
   0x2957b14c85a63f`, `primeOf(256)` equal `curves/table.json`; `Hook.CAP_DIVISOR == 125`, `LAUNCH_PRICE ==
   5·10¹²`, `TRADING_OPENS_AT == 1016`, `feeAt(0) == 500`; the hook's code does not contain the selector of
   `OPEN_GAS_FLOOR()` (v1.2); `Collection.totalOwed() == 0` and `hookDue() == 0`.
6. **Initial state.** `Token.totalSupply() == 0`, `launchMinted() == false`; `Hook.launched() == false`,
   `launchReserve() == queue() == projectDue() == 0`, `capNow() == 0`, `launchLiquidity() == 0`; the pool key is not initialised in the PoolManager
   (`getSlot0` returns a zero price); `openPool()` reverts `TradingClosed` in a simulation.
7. **Lock derivation.** `Collection.lockOf(miner, level, serial, counter)` equals the miner's own derivation
   for that chain id and collection address for at least three inputs (the published vectors are for chain
   id 1 and a fixed test address and will not match a real deployment).
8. **`PROJECT`** can receive ETH (a simulated plain transfer succeeds). If it cannot, the project share is
   locked for ever.
9. **Dry run.** Before `MINT_START` an `eth_call` of `mint` with a solved lock and the right value reverts
   `NotStarted` and for no other reason.

### 27.6 Networks

| | Ethereum mainnet (1) | Sepolia (11155111) |
|---|---|---|
| Contracts | `Collection`, `Hook` | `TestnetCollection`, `TestnetHook` (section 28) |
| `POOL_MANAGER` | `0x000000000004444c5dc75cB358380D2e3dE08A90` | `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` — Uniswap v4 deployments page, read 2026-12-11; 24 009 bytes of code like mainnet's; the whole suite runs against it on a Sepolia fork |
| `WETH` | `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2` | `0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14` — the wrapped native token Uniswap lists for Sepolia, read 2026-12-11; `deposit`, `transfer`, `withdraw` and `unwrapRoyalties()` exercised on the fork |
| CREATE2 deployer | `0x4e59b44847b379578588920cA78FbF26c0B4956C` | same address; check it has code |
| `PROJECT` | the owner's multisig | the test deployer |
| `START_BITS` / `LAUNCH_BITS` | 54 / 86 | chosen per test run (for example 40 / 44 to reach the gate quickly) |
| Renderer | `Renderer` (section 16) | `Renderer`, the same code; `PlaceholderRenderer` only with `PLACEHOLDER_RENDERER=true` (section 28.1) |
| Names | `PQuantum` / `PQ`, `PQuantum` / `PQUANTUM` | the same |

Order of work: local anvil fork of mainnet with the mainnet contracts (free, repeatable) → Sepolia with the
testnet variants → mainnet. Both chains have 12 s slots, EIP-2935 and Fusaka.

---

## 28. Testnet variants and the sweep

Testnet ETH is scarce and a full run to the gate moves 6.83 ETH through the collection (2.05 ETH of it to
the hook), so testnet deployments must be able to give it back. The mainnet contracts stay exactly as
specified: ownerless, no sweep path.

### 28.1 The variants

| Contract | Is | Adds | Mainnet guard |
|---|---|---|---|
| `TestnetCollection` (`contracts/core/src/testnet/`) | `Collection` | immutable `SWEEPER`; `sweep()` — only `SWEEPER`, non-reentrant, sends the whole ETH balance to `SWEEPER`, emits `Swept(to, amount)` | constructor reverts `MainnetForbidden` when `block.chainid == 1` |
| `TestnetHook` (`contracts/market/src/testnet/`) | `Hook` | immutable `SWEEPER`; `sweep()` — only `SWEEPER`, non-reentrant: removes all of the hook's liquidity if the pool is open, then sends every wei and every TOKEN the hook holds to `SWEEPER`, emits `Swept(to, eth, token, liquidityRemoved)` | constructor **and** `sweep()` revert `MainnetForbidden` when `block.chainid == 1` |

Constructors: the parent's arguments followed by `address sweeper` (non-zero). There is no testnet `Token`.
The variants are subclasses in their own files; `Collection` and `Hook` contain none of their code. What
the parents expose for them — `Collection._checkLock` is `internal virtual` (used by test harnesses),
`Hook.unlockCallback` is `virtual` and a few helpers are `internal` — changes no behaviour of the mainnet
contracts. `sweep()` breaks invariant 11.5 and the hook's books on that deployment by design: after a sweep
the deployment is retired.

Testnets use the real renderer (section 16) like mainnet. A placeholder renderer remains from the time
before the art existed (the `Collection` constructor requires renderer code) and is deployed only when the
deploy script is run with `PLACEHOLDER_RENDERER=true`; the script refuses that flag on chain id 1 and refuses
an already deployed placeholder unless the flag is set. It is
`PlaceholderRenderer` in `contracts/core/src/testnet/` (`SPEC_CHANGES.txt`, core change K-2). It implements
section 16, never reverts, returns a small valid `data:` URI whose SVG shows the token id, the level and
the seed (or "sealed"), names itself a placeholder in every output and through `IS_PLACEHOLDER()`, and its
constructor reverts `MainnetForbidden` on chain id 1. This contract is a test aid, not art.

`contracts/integration/script/Sweep.s.sol` performs steps 2 to 6 of 28.2 and prints the amounts; it refuses
chain id 1.

### 28.2 Sweep before redeploy

Before any redeployment on a testnet, in this order, from the `SWEEPER` account:

1. Stop the test miners (nothing can pause the contracts; a late mint only means repeating steps 3–5).
2. `Hook.unwrapRoyalties()` if the hook holds WETH — the sweep moves ETH and TOKEN only.
3. `TestnetHook.sweep()`. Works before and after the pool opening.
4. `Collection.flushToHook()` is **not** needed: a deferred hook share sits in the collection and is taken
   by the next step.
5. `TestnetCollection.sweep()`.
6. Check: `address(hook).balance == 0`, `address(collection).balance == 0`, the hook's position liquidity in
   the PoolManager is 0, the two `Swept` events add up to what was put in minus gas, rent already claimed
   and ETH sold out of the pool to other accounts.
7. Record the retired addresses and the sweep transaction hashes in `docs/` and never point the miner or
   the site at them again.

Test accounts recover their own share by `claim` (rent) and by selling TOKEN before step 3; whatever they
leave is swept. Only then deploy again (section 27.3 with a new nonce plan and a newly mined salt).
