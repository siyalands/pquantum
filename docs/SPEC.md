# SPEC — COLLECTION / TOKEN

Single source of truth for the contracts, the browser miner and the site. `COLLECTION` (the ERC-721) and
`TOKEN` (the ERC-20) are placeholders for names the owner sets before deployment.

Status: draft 1, 2026-12-11. Built from `docs/PLAN.md`, `docs/REFERENCE.md`, the A5 simulation report,
`miner/BENCHMARK.md`, `curves/` and the owner's six later decisions (curve per lock, one difficulty
controller, no owner, delayed seed, reference economy on mainnet, renderer interface only). Where this file
and an older document disagree, this file wins. Section 24 lists every deviation.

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

Nothing was deployed, signed or sent anywhere.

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
| Hook | Our Uniswap v4 hook contract; also the treasury that receives mint ETH, fees and royalties, and buys and burns TOKEN |
| Queue | ETH held by the hook waiting to be spent on buyback |
| Reveal | Fixing a token's seed from its commit and the hash of the block after its mint block |
| Seed | 32 bytes that determine the character; input to the renderer |

---

## 2. Contracts and deployment

### 2.1 Contracts

| Contract | Responsibility | Privileged roles |
|---|---|---|
| `Primes` | Data only: the prime table as contract code (section 4.3) | none |
| `Collection` | ERC-721. Lock verification, difficulty controller, epochs and price, payment split, rent accounting, burn (mints TOKEN), seed reveal, ERC-2981 | none |
| `Token` | ERC-20 with EIP-2612 permit. Genesis supply to the hook; later minted only by `Collection` on burns; anyone may burn their own balance | none |
| `Hook` | Uniswap v4 hook for the single ETH/TOKEN pool: trading gate, trade fee, launch fee decay, liquidity lock; treasury: project share, buyback-and-burn | none |
| `Renderer` | Builds `tokenURI` and `contractURI`. Art is not specified here; only the interface (section 16) | none |

No contract has an owner, admin, pauser, proxy, upgrade path, parameter setter, minter list or withdrawal
function other than those specified here. Every address and number is a compile-time constant or a
constructor-set `immutable`. The project's share of hook income is paid to the immutable `PROJECT` address by
a function anyone can call.

### 2.2 Deployment (one script, no privileged step afterwards)

The contracts reference each other through immutables, so addresses are predicted before deployment.

1. Deploy `Primes` (code = `0x00 ‖ primes.bin`) and `Renderer`.
2. Predict the `Token` and `Collection` addresses: the `CREATE` addresses of the deployer account at the
   nonces it will have in steps 4 and 5.
3. Deploy `Hook` through the canonical CREATE2 deployer (`0x4e59b44847b379578588920cA78FbF26c0B4956C`) with a
   salt mined so that `uint160(hook) & 0x3FFF == 0x2ACC` (section 15.1). Its constructor arguments include
   the predicted `Token` and `Collection` addresses. The constructor MUST revert unless its own address has
   exactly those flag bits.
4. Deploy `Token`. Constructor MUST revert unless `hook` has code, `Hook.TOKEN() == address(this)` and
   `Hook.COLLECTION() == collection`. It mints `GENESIS_SUPPLY` to the hook.
5. Deploy `Collection`. Constructor MUST revert unless `Hook.COLLECTION() == address(this)`,
   `Token.COLLECTION() == address(this)`, `Token.HOOK() == hook`, `PRIMES.codehash == PRIMES_CODEHASH`,
   `MIN_BITS ≤ START_BITS ≤ LAUNCH_BITS ≤ MAX_BITS` and `MINT_START ≥ block.timestamp`.
6. Call `Hook.launch{value: LAUNCH_ETH}()` (section 15.3). It is callable once, by anyone, only with exactly
   `LAUNCH_ETH`; the outcome does not depend on the caller.

Minting opens by itself at `MINT_START`. Trading opens by itself when token 1016 exists (section 15.4).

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
| `GENESIS_SUPPLY` (constant in `Token`) | deployment parameter; reference 1 000 000·10¹⁸ | TOKEN base units | owner | **check** |
| TOKEN decimals | 18 | | reference | yes |

### 3.3 Hook

| Name | Value | Unit | Source | Sure? |
|---|---|---|---|---|
| `TRADING_OPENS_AT` | 1016 | tokens minted (end of epoch 6) | reference | yes |
| `FEE_BPS` | 500 | bps of the ETH side | reference, live value (launched at 250, raised by its owner) | **check** — can never be changed |
| `DECAY_START_BPS` | 5000 | bps | reference | fairly |
| `DECAY_WINDOW` | 600 | s | reference | yes |
| `SHIFT_BPS` | 100 | bps of price per block (buyback) | reference, live value | **check** |
| `SHIFT_Q96` | 78834968213693974763009544974 | `floor(2⁹⁶·sqrt(10000 / 10100))` | derived from `SHIFT_BPS` | yes |
| `CAP_PER_BLOCK` (immutable) | 0.04 ETH | wei per block (buyback) | reference, live value (changed three times by its owner) | **check** — scales with pool depth |
| `PROJECT_BPS` | 2500 | bps of every hook inflow | reference, live value (launched at 3000) | **check** |
| `PROJECT` (immutable) | deployment parameter | address | owner | **check** |
| `LAUNCH_ETH` (immutable) | deployment parameter; reference 5 ETH | wei | owner | **check** |
| `INIT_SQRT_PRICE_X96` (immutable) | `floor(sqrt(floor(GENESIS_SUPPLY·2¹⁹² / LAUNCH_ETH)))` | Q64.96 | derived; for 1 000 000 TOKEN / 5 ETH it is `0x1bf36ae31d6e461e24ca4ec9691`, the reference pool's value | yes |
| Pool key | `currency0 = address(0)` (ETH), `currency1 = TOKEN`, `fee = 0`, `tickSpacing = 60`, `hooks = Hook` | | reference | yes |
| `TICK_LOWER`, `TICK_UPPER` | −887220, 887220 | ticks (full range) | reference | yes |
| Hook flags | `0x2ACC` | low 14 address bits | reference; section 15.1 | yes |
| `POOL_MANAGER` (immutable) | `0x000000000004444c5dc75cB358380D2e3dE08A90` | Uniswap v4, Ethereum mainnet | Uniswap deployments page, read 2026-12-11 | verify again at deployment |
| `WETH` (immutable) | `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2` | WETH9, mainnet | well known; not re-read | verify at deployment |

Chain: Ethereum mainnet, chain id 1, 12 s slots. The fork in force must include EIP-2935 (Pectra) and prices
`MODEXP` per EIP-7883 (Fusaka); both are live.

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
`a`, `b`, `Gx`, `Gy`, `n` of the table, `table.bin` and `extras.json` are no longer used by any component.

`primes.bin` = the 217 primes, each as 32 bytes big-endian, in order of `b` (6944 bytes; SHA-256
`bd363412b82711929f25d48947525ea5ed802c179c09defebedf507efe384954`). The `Primes` contract's runtime code is
`0x00 ‖ primes.bin` (6945 bytes); its code hash is `PRIMES_CODEHASH`. `p_b` is read with
`extcodecopy(PRIMES, mem, 1 + 32·(b − 40), 32)`.

`curves/generate.py` MUST be extended to write `curves/primes.bin` and `curves/verify.py` to check it
(length, order, primality, `p ≡ 3 mod 4`, exact bit length, hash). Facts used later and checked for the
committed table: every `p_b` has exactly `b` bits; `p_b ≡ 3 (mod 4)`; `p_b + 1 + 2·sqrt(p_b) < 2^b` for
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
             (p^i ≢ 1 mod n for i = 1…32; also rejects supersingular curves, n = p + 1)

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
exactly. The lock is bound to `msg.sender`; there is no recipient argument. Nothing else is submitted: `b`,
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
 13  send the hook its share (section 11.4)                       last external interaction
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
  burned (the hook reads `mintedAt(1016)`).
- The order of checks 1–7 is normative only in that a call failing several of them may revert with any of
  the corresponding errors; tests MUST trigger one failure at a time.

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
    require msg.sender is the owner of id or approved for it            else NotOwnerOrApproved
    amount = claimable(id) ; require amount > 0                         else NothingToClaim
    cursor[id] = accPerToken
    send amount wei to ownerOf(id)                                      else TransferFailed (whole call reverts)
    emit RentClaimed(id, owner, amount)

claimMany(ids): same per id, in the order given, one ETH transfer and one event per paid id; ids with nothing
                to claim are skipped; reverts NothingToClaim if the total is 0; reverts NotOwnerOrApproved if
                any id fails the authorisation.
```

Transfers do not touch rent: unclaimed rent travels with the token. A token earns nothing in its own epoch.
While nobody has burned, every eligible token earns exactly `RENT_STEP` per later mint.

### 11.4 Sending the hook its share

```
amount = toHook + hookDue ; hookDue = 0
(ok, ) = HOOK.call{value: amount}("")
if ok: emit HookFunded(amount)   else: hookDue = amount ; emit HookDeferred(amount)

flushToHook(): non-reentrant; same with amount = hookDue; reverts NothingToClaim if hookDue == 0;
               reverts TransferFailed if the call fails
```

A failing hook can never block a mint.

### 11.5 Invariant

At the end of every transaction:

```
address(collection).balance  ≥  Σ claimable(id) over all living tokens  +  hookDue
```

Why it holds: a mint adds `toLive` wei to the balance and `floor(toLive·ACC_SCALE / liveEligible)` to the
accumulator, so the `liveEligible` earning tokens together gain at most `toLive`; each claim pays
`floor(…)` of what its token gained; a token burned before its epoch joined never enters `liveEligible`;
a burned eligible token is paid in the burn itself and leaves `liveEligible`. All rounding is down, towards
the contract. The remainder (dust: a few thousand wei over 5 000 mints in `sim/results/v7_rent.md`) stays in
the contract for ever; there is no sweep. ETH forced into the contract (self-destruct) only increases the
left side.

`sim/rent_reference.py` is the integer model of sections 10–12; `sim/results/economy_vectors.json` is a
191-step trace (mint / claim / burn with the resulting `accPerToken`, `liveEligible`, balance, hook total,
reward) that the contract tests MUST reproduce. The same fuzz (random mint / claim / burn) MUST be a Foundry
invariant test.

---

## 12. Burn and TOKEN minting

```
burnRewardAt(id, minted):
    n = epochOf(minted) ; r = n − epochOf(id)
    if r == 0: return BURN_BASE
    i = epochSize(n) − 1
    a = clamp(minted − createdBefore(n) − 1, 0, i)          // 0-based position of the last token inside epoch n
    return (BURN_BASE >> (r − 1)) · (2·i − a) / (2·i)       // floor; 0 once r − 1 ≥ 70

burnReward(id) = burnRewardAt(id, totalMinted)

burn(id):                                                    non-reentrant
    owner = ownerOf(id)
    require msg.sender is owner or approved                  else NotOwnerOrApproved
    require totalMinted > id                                 else NoNextMintYet
    require block.timestamp ≥ mintedAt(id) + BURN_DELAY      else TooFresh
    rent   = claimable(id)
    reward = burnReward(id)
    if joined(epochOf(id)): liveEligible −= 1
    else:                   burnedInEpoch[epochOf(id)] += 1
    totalBurned += 1 ; burn the ERC-721 token (the mint record stays readable)
    if reward > 0: TOKEN.mint(owner, reward)
    if rent   > 0: send rent wei to owner                    else TransferFailed
    emit Burned(id, owner, reward, rent)
```

In its own epoch a token returns 1000 TOKEN. During the next epoch the amount slides linearly, by tokens
minted, from 1000 to 500; during the one after from 500 to 250; and so on, continuous at epoch borders. The
last token of an epoch can only be burned once the next epoch has begun and then gets 1000 (`a = 0`).

Check values (`burnRewardAt(id, minted)`, in TOKEN): (1, 9) = 1000; (1, 10) = 966.666…; (1, 16) =
766.666…; (1, 24) = 500; (1, 25) = 500; (1, 26) = 491.935…; (1, 56) = 250; (8185, 24568) = 750.015…;
(1, 9796) = 1.761….

Unrevealed tokens can be transferred and burned like any other.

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
- Residual choice 1 (fallback): the fallback seed depends only on the commit, so a holder knows both
  candidates one block after minting and would get the fallback if **nobody at all** revealed the token for
  27.3 hours. That needs minting to be stopped for that long (the next mints finalise it) and nobody willing
  to spend about 50k gas. It is one alternative draw, not a re-roll.
- Residual choice 2 (block builder): whoever builds block `B + 1` can grind its hash (for example through
  the extra-data field) and so choose the seed of the token minted in block `B`. A miner who is, or pays, a
  block builder can pick traits. Ordinary miners cannot. See section 26, point 1.

---

## 14. Token

ERC-20, 18 decimals, EIP-2612 `permit`, name and symbol set in the constructor.

- Constructor mints `GENESIS_SUPPLY` to `HOOK` (after the checks of section 2.2).
- `mint(address to, uint256 amount)`: callable only by `COLLECTION` (else `NotCollection`). No cap. Used
  only by `Collection.burn`.
- `burn(uint256 amount)`: burns from `msg.sender`. No `burnFrom`.
- Nothing else: no owner, no minter list, no pause, no fee on transfer, no blocklist.

---

## 15. Hook

Our own contract; nothing is reused from the reference besides the rules. It MUST be developed and tested
against the Uniswap v4 core version deployed at `POOL_MANAGER`. All callbacks MUST revert `NotPoolManager`
unless `msg.sender == POOL_MANAGER`, and `WrongPool` unless the key is exactly the pool key of section 3.3.

### 15.1 Permissions

Address flag bits `0x2ACC`:

| Bit | Flag | Used for |
|---|---|---|
| 13 | `beforeInitialize` | only the hook itself may create a pool with this hook |
| 11 | `beforeAddLiquidity` | only the hook itself, only during `launch` |
| 9 | `beforeRemoveLiquidity` | always reverts: liquidity can never be withdrawn |
| 7 | `beforeSwap` | trading gate; fee when ETH is the specified currency |
| 6 | `afterSwap` | fee when ETH is the unspecified currency; buyback |
| 3 | `beforeSwapReturnsDelta` | to take the fee in `beforeSwap` |
| 2 | `afterSwapReturnsDelta` | to take the fee in `afterSwap` |

No donate hooks, no after-liquidity hooks, no after-initialize hook. v4 does not call a hook for actions the
hook itself starts (`noSelfCall` in `Hooks.sol`), so the hook's own buyback swaps pay no fee and cannot
recurse; a test MUST prove this on a mainnet fork.

### 15.2 Money in

```
_fund(amount):                                   // every ETH inflow, at the moment it arrives
    share = amount · PROJECT_BPS / 10000         // floor
    projectDue += share ; queue += amount − share
    emit Funded(source, amount, queue)

receive():
    if msg.sender == POOL_MANAGER or msg.sender == WETH: return        // accounted by the code that asked for it
    _fund(msg.value)
```

Inflows: (1) mint ETH pushed by the collection; (2) trade fees; (3) ERC-2981 royalties — marketplaces pay
the hook; ETH lands in `receive()`, WETH is converted by `unwrapRoyalties()`; (4) any ETH anyone sends.
`receive()` MUST NOT revert for any sender and MUST NOT make external calls.

```
withdrawProject():   non-reentrant, anyone; amount = projectDue (revert NothingDue if 0); projectDue = 0;
                     send to PROJECT (revert TransferFailed on failure); emit ProjectPaid(amount)
unwrapRoyalties():   non-reentrant, anyone; bal = WETH.balanceOf(this) (revert NothingDue if 0);
                     WETH.withdraw(bal); _fund(bal)
```

Invariant: `address(hook).balance ≥ queue + projectDue`. Nobody can withdraw the queue; it can only be
spent by the buyback. Other ERC-20 tokens sent to the hook are stuck for ever (accepted limitation).

### 15.3 Pool and launch

```
launch():                                         payable, non-reentrant, anyone, once
    require !launched                             else AlreadyLaunched
    require msg.value == LAUNCH_ETH               else WrongLaunchValue
    require TOKEN.balanceOf(this) ≥ GENESIS_SUPPLY
    launched = true
    POOL_MANAGER.initialize(key, INIT_SQRT_PRICE_X96)
    inside POOL_MANAGER.unlock:
        liq = getLiquidityForAmounts(INIT_SQRT_PRICE_X96, sqrtAt(TICK_LOWER), sqrtAt(TICK_UPPER),
                                     LAUNCH_ETH, GENESIS_SUPPLY)          // v4-periphery LiquidityAmounts
        modifyLiquidity(key, {TICK_LOWER, TICK_UPPER, +liq, salt 0}) ; settle both currencies
    ETH not used (rounding dust)  → _fund(dust)
    TOKEN left in the hook        → TOKEN.burn(all of it)
    emit Launched(liq, ethUsed, tokenUsed)

beforeInitialize(sender, …):        require sender == address(this)                    else NotAllowed
beforeAddLiquidity(sender, …):      require sender == address(this) and launch is in progress   else NotAllowed
beforeRemoveLiquidity(…):           revert LiquidityLocked
```

The position belongs to the hook, which has no function that decreases it or collects from it. Liquidity is
permanent. Mint ETH arriving before `launch` is queued as usual.

### 15.4 Trading gate

```
tradingOpen() = tradingSince ≠ 0 or (launched and COLLECTION.totalMinted() ≥ TRADING_OPENS_AT)

_openGate():                                      // first step of beforeSwap and of buyback()
    if tradingSince ≠ 0: return
    require launched and COLLECTION.totalMinted() ≥ TRADING_OPENS_AT       else TradingClosed
    tradingSince = COLLECTION.mintedAt(TRADING_OPENS_AT)                   // time of the threshold mint, not of the first trade
    emit TradingOpened(tradingSince)
```

Before that every swap and `buyback()` revert `TradingClosed`. Once latched the gate never closes.

### 15.5 Fee

```
feeAt(ts):                                        // bps
    if tradingSince == 0 or ts ≥ tradingSince + DECAY_WINDOW: return FEE_BPS
    if ts ≤ tradingSince: return DECAY_START_BPS
    return FEE_BPS + (DECAY_START_BPS − FEE_BPS) · (tradingSince + DECAY_WINDOW − ts) / DECAY_WINDOW      // floor

currentFee() = feeAt(block.timestamp)
```

Check values: +1 s → 4992, +300 s → 2750, +599 s → 507, +600 s → 500.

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
afterSwap:   if ETH is the unspecified currency: take the fee (rows 3–4) ; then _buyback()
```

In `beforeSwap` the fee is returned as a positive *specified* delta (`BeforeSwapDelta(fee, 0)`), in
`afterSwap` as a positive *unspecified* delta (`int128 fee`); in both cases the hook then calls
`POOL_MANAGER.take(ETH, address(this), fee)` and `_fund(fee)`, and emits `FeeTaken(buying, fee)`. The LP-fee
override returned by `beforeSwap` is 0. The sell-in and buy-in formulas follow the reference's observed
behaviour; the rounding of the two exact-output rows and of the first row is the author's choice (the
reference's is unknown to the wei).

### 15.6 Buyback and burn

Runs at the end of `afterSwap` of every swap by anyone, and in the public `buyback()` (which wraps the same
code in `POOL_MANAGER.unlock`).

```
_touchBlock():                                    // in beforeSwap and in buyback(), right after _openGate()
    if block.number ≠ capBlock:
        capBlock = block.number ; spentInBlock = 0
        blockStartSqrt = current sqrtPriceX96 of the pool           // before anything traded through the hook in this block

_buyback():
    if queue == 0: return
    budget = min(queue, CAP_PER_BLOCK − spentInBlock) ; if budget == 0: return
    limit  = mulDiv(blockStartSqrt, SHIFT_Q96, 2^96)                // TOKEN price at most 1 % above the block-start price
    if current sqrtPriceX96 ≤ limit or limit ≤ MIN_SQRT_PRICE: return
    delta  = POOL_MANAGER.swap(key, {zeroForOne: true, amountSpecified: −budget, sqrtPriceLimitX96: limit}, "")
    spent  = ETH paid (≤ budget) ; bought = TOKEN received
    settle `spent` ETH to the pool manager ; take `bought` TOKEN to the hook ; TOKEN.burn(bought)
    queue −= spent ; spentInBlock += spent
    emit BoughtAndBurned(spent, bought, queue)

buyback():   non-reentrant, anyone; _openGate(); _touchBlock(); _buyback() inside unlock
```

Two per-block limits, the tighter wins, both shared by every buyback in the block: `CAP_PER_BLOCK` (ETH) and
`SHIFT_BPS` (price move relative to the price at the first hook touch of the block). "Block" is
`block.number` (12 s on mainnet; the reference used the L1 block number, so no adaptation is needed). The
fee of the swap that triggered the buyback is already in the queue when it runs. The buyback never spends
more than `queue`. `SHIFT_BPS < 2·FEE_BPS` holds by construction (100 < 1000), so buying ahead of a buyback
and selling after it always loses more in fees than the buyback can move the price.

### 15.7 Royalties

`Collection.royaltyInfo(tokenId, salePrice) = (HOOK, salePrice · ROYALTY_BPS / 10000)` for every token.
ERC-2981 is advisory; marketplaces that ignore it pay nothing.

---

## 16. Renderer interface

Art is not decided. The core depends only on this interface; `RENDERER` is an immutable of `Collection`.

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

Requirements: both functions are `view`, MUST NOT revert for any input (including `revealed = false`), and
depend only on their arguments and on immutable art data. The image MUST be a function of `seed` only (the
plan: the level is not drawn); `level`, `epoch`, `mintedAt` may appear as metadata attributes. The renderer
has no owner and cannot be replaced, so it MUST be finished and tested (byte-for-byte against the JS
reference renderer) before `Collection` is deployed. `Collection.tokenURI(id)` reverts `NoSuchToken` for
unminted or burned ids, otherwise returns `RENDERER.tokenURI(data)`; `Collection.contractURI()` forwards.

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

`commitOf` returns the commit before the reveal; after the reveal an implementation MAY have overwritten it
with the seed (then it returns 0). The site and tests take the commit from the `Mined` event.
`supportsInterface` returns true for `0x01ffc9a7`, `0x80ac58cd`, `0x5b5e139f`, `0x2a55205a`, `0x49064906`.
`canBurn`: `hasNext = totalMinted > id`, `readyAt = mintedAt + BURN_DELAY`, `ok` = both gates pass and the
token exists.

### 17.2 Token

```solidity
interface IToken /* is IERC20, IERC20Metadata, IERC20Permit */ {
    function mint(address to, uint256 amount) external;     // only COLLECTION
    function burn(uint256 amount) external;
    function COLLECTION() external view returns (address);
    function HOOK() external view returns (address);
    function GENESIS_SUPPLY() external view returns (uint256);
    error NotCollection();
    error BadDeployment();
}
```

### 17.3 Hook

```solidity
interface IHook /* is IHooks, IUnlockCallback */ {
    function launch() external payable;
    function buyback() external;
    function withdrawProject() external;
    function unwrapRoyalties() external;
    // plus a payable receive() as specified in section 15.2

    function launched() external view returns (bool);
    function tradingOpen() external view returns (bool);
    function tradingSince() external view returns (uint64);
    function currentFee() external view returns (uint256 bps);
    function feeAt(uint256 timestamp) external view returns (uint256 bps);
    function queue() external view returns (uint256);
    function projectDue() external view returns (uint256);
    function capState() external view returns (uint256 capBlock, uint256 spentInBlock, uint160 blockStartSqrt);
    function poolKey() external view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks);
    function totals() external view returns (uint256 funded, uint256 fees, uint256 spentOnBuyback, uint256 tokenBurned, uint256 projectPaid);

    function POOL_MANAGER() external view returns (address);
    function TOKEN() external view returns (address);
    function COLLECTION() external view returns (address);
    function WETH() external view returns (address);
    function PROJECT() external view returns (address);
    function LAUNCH_ETH() external view returns (uint256);
    function CAP_PER_BLOCK() external view returns (uint256);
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
    error WrongLaunchValue();
    error NothingDue();
    error TransferFailed();
    error Reentrancy();
    error BadDeployment();
    error HookNotImplemented();
}
```

`Funded.from` is the sender for `receive()`, `POOL_MANAGER` for fees, `WETH` for unwrapped royalties.
Callbacks without a flag revert `HookNotImplemented`.

### 17.4 Renderer

Section 16.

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
   Before solving, run the exact contract check (`isPrime` of section 6.3 and `n·G = O`).
   Measured (`sim/results/v6_order_search.md`): 44–127 counters tried per lock at 54–64 bits (theory
   `≈ 1.575·b`), and the whole search costs 2.3 % of the solve at 40 bits, 0.3 % at 54, 0.13 % at 64,
   0.01 % at 80 (in group operations; BSGS additions are not batched, so allow a few times that in time).
3. **Solve** `k·G = P` (unchanged engines). Persist progress per lock, keyed by `root`.
4. **Submit** `mint(level, serial, counter, n, k)` from the same address with `value = mintPrice()`, after a
   successful `eth_call` simulation. On `OneMintPerBlock`, `LevelTooLow` or `WrongPayment` (epoch boundary)
   keep the solution and resubmit; it does not expire.
5. **Policy** (from A5, confirmed here): aim at `requiredBits()` with margin 0; never abandon a lock when the
   level rises; hold finished solutions and submit when valid; use a fresh serial per lock (lowest unused);
   when the level sits on the floor and the 90th-percentile finish time (1.7× expected) is after the epoch
   ends, aim at the next epoch's floor. Show expected time, never a progress bar to 100 %.
6. A submitted transaction reveals `k`, but `k` is useless to anyone else (section 22, A4). A private
   mempool is optional; it only avoids paying for a revert when someone else takes the block.

---

## 19. Test vectors

### 19.1 Lock vectors — `sim/results/lock_vectors.json`

Generated by `python3 sim/lock_reference.py vectors` (solutions for the 54- and 64-bit locks come from the
project's miner and are stored in `sim/results/lock_vectors_k.json`); re-checked by
`python3 sim/lock_reference.py check sim/results/lock_vectors.json`. `curves/vectors.py` MUST be updated to
implement sections 5–7 and 13 independently and reproduce this file's values; the miner and the contracts
MUST pass it.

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
vectors can be minted.

### 19.2 Other vectors

- Controller: the two tables in section 9. The contract tests MUST also fuzz `currentLevel` against a
  direct transcription of the pseudocode.
- Economy: `sim/results/economy_vectors.json` (section 11.5) and the check values in sections 10–12.
- Fee decay and fee amounts: section 15.5 check values; for the four swap kinds at `f = 500`: 1 ETH exact in
  → fee 0.05 ETH; 0.01 ETH exact out → gross 0.010526315789473685, fee 0.000526315789473685; pool delivered
  0.519455 ETH → fee `ceil(0.519455e18 · 500 / 10000)`.
- Hook: fork tests against mainnet at a pinned block, covering every row of section 15.5, the gate, both
  buyback limits, `launch`, and each revert of 15.3.

---

## 20. Gas estimates

Measured with `docs/seed/LockVerifier.sol` (not optimised beyond `a = −3` doubling), solc via-IR, optimizer
200 runs, `evm_version = osaka` (EIP-7883 `MODEXP` pricing), forge 1.5.1. Lock check only (sections 5–7):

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

The plan's "107k–118k for the plain verify at 64–80 bits" was a whole test call with one scalar
multiplication on a general-`a` curve; the per-lock scheme adds the second multiplication (`n·G`), the
primality test and one more hash-to-curve.

Everything else in `mint` (estimated from opcode costs, not measured): intrinsic 21k + calldata ≈ 1k;
controller/global slot 5k; accumulator slot 5k; prime table read 3k; serial bit 5k (22k for the first serial
in a 256-serial word); ERC-721 owner slot 22k, balance 5k (22k for a first token); commit slot 22k; events
≈ 6k; auto-reveal of one older token ≈ 13k; hook call with its two counters and event ≈ 19k; arithmetic and
dispatch ≈ 5k. About **132k** for a returning miner, **166k** for an address's first mint, plus ≈ 25k on
the first mint of an epoch.

| Level | `mint` total, returning miner | first mint of an address |
|---|---|---|
| 54 | ≈ 250–260k | ≈ 285–295k |
| 64 | ≈ 280k | ≈ 315k |
| 72 | ≈ 290k | ≈ 325k |
| 80 | ≈ 300–310k | ≈ 335–345k |
| 90 | ≈ 335k | ≈ 370k |
| 128 | ≈ 425k | ≈ 460k |

So **about 0.3–0.35 million gas at the levels the simulation expects (75–90 bits)**; the reference mint
costs 0.16–0.20 million. A cheaply failing mint (wrong block, level, payment) costs about 25–30k. Possible
savings, none required: a windowed multiplication (≈ −15 % on the two multiplications), fewer Miller–Rabin
rounds (≈ 1.5–2k each). `reveal` ≈ 45–50k as a standalone transaction; `claim` ≈ 45–60k; `burn` ≈ 90–110k
(all estimates).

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
| A10 | **Seed grinding / waiting for a rare character** | Section 13.5: impossible for ordinary miners; two residual cases stated (27-hour fallback; block builder) |
| A11 | **Forcing the fallback seed** | Fallback only after 8191 blocks by block arithmetic; a failed history read inside the window reverts |
| A12 | **Reentrancy on ETH flows** | `mint`, `claim`, `claimMany`, `burn`, `reveal`, `flushToHook` and the hook's public functions are non-reentrant; state is final before any external call; tokens are minted without receiver callbacks; the hook's `receive()` makes no calls; a failing hook transfer is deferred, a failing payout reverts only its own call |
| A13 | **Rounding in rent** | All divisions floor in the contract's favour; invariant 11.5 with fuzz; dust stays |
| A14 | **Rent theft through transfer tricks** | Rent is keyed to the token, paid to the current owner, cursor updated before the transfer of ETH |
| A15 | **Unbounded TOKEN minting** | Only `Collection.burn` mints, at most 1000 per burned token; no minter list |
| A16 | **Liquidity or treasury withdrawal** | No such function exists; `beforeRemoveLiquidity` reverts; the queue can only be swapped and burned; the project share goes to a fixed address |
| A17 | **Pool hijack** (initialise the pool first at a bad price; other pools on the hook) | `beforeInitialize` admits only the hook; `launch` is atomic and its result is caller-independent; callbacks check the caller and the key |
| A18 | **Fee-on-buyback loop** | v4 skips hooks for the hook's own swaps; test required |
| A19 | **Sandwiching the buyback** | Per-block caps: 1 % price move from the block-start price and `CAP_PER_BLOCK`; round-trip fee (10 %) exceeds the move |
| A20 | **Price manipulation before a buyback** (pump in block N so block N+1 buys high) | Costs the manipulator the fee both ways on the whole pump; the protocol's loss is bounded by `CAP_PER_BLOCK` × the pump per block. The block-start anchor is the price before the block's first hook-touching swap |
| A21 | **Fee avoidance through another pool** | Anyone can create another TOKEN pool without our hook. Same as the reference; the locked liquidity and the buyback stay in ours. Accepted |
| A22 | **Misdeployment** (wrong predicted address, wrong table) | Constructors cross-check every immutable and the table's code hash; the hook checks its own flag bits |
| A23 | **Timestamp games by proposers** | Mainnet timestamps are fixed by the slot; a proposer cannot shift them |
| A24 | **Level beyond the table** | The floor is capped at `MAX_BITS`; a controller level above 256 bits simply waits for decay. Unreachable in practice |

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
   against `2^(b/2)`: `10^−8` of the solve at 128 bits), but baby-step giant-step memory (`p^(1/4)` points:
   2³² at 128 bits) must be replaced by a kangaroo walk or by SEA point counting; the browser engine's
   WebGPU path is limited to 192-bit fields today.
4. **Gas** grows linearly: ≈ 0.43M at 128 bits, ≈ 0.65M at 256.
5. **Meaning.** A 128-bit lock is `2^64` work, a 256-bit lock is the strength of real-world curves. The
   controller would only reach these sizes if that much computing power showed up, which is the "canary"
   reading of the level.

Nothing in the contracts needs to change for high levels; only the miner's point-counting method does.

---

## 24. Deviations

### From `docs/PLAN.md`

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

### From the reference rules (`docs/REFERENCE.md`)

| Reference | Here | Reason |
|---|---|---|
| Hash PoW chained to the previous mint and a recent block; solutions die at every mint | ECDLP locks that never expire | plan |
| Wall after id 16 376 | None | plan |
| 30 s target, owner-settable pace | 60 s, fixed | plan; decision 3 |
| Owner can change fee, shift, cap, project share, renderer, royalty; withdraw queue and liquidity; add minters | None of these functions exist; live values frozen | decision 3 |
| Pool created and funded by the owner in separate calls | `launch()`: one call, anyone, exact value | no owner; closes the initialisation race |
| Claim and burn: owner only (operators unknown) | Owner or approved; proceeds always to the owner | marketplace and vault compatibility; author's choice |
| `claimMany` behaviour on empty tokens unknown | Skips them, reverts only if the total is zero | author's choice |
| Rent when no eligible token is alive: unknown | Whole payment to the hook | author's choice (A5 suggestion) |
| Fee rounding on buys and exact-output swaps unknown | Section 15.5 | author's choice |
| `epochPriceCeilingSqrt`, `posFloorSqrt` views | Omitted | informational in the reference; no effect observed |
| Staking, status tiers, one-of-ones | Omitted | plan |
| Streak counters in the mint event | Omitted | no streaks |
| L2 block numbers (`ArbSys`) for the one-per-block rule and the anchor | `block.number` | mainnet |

---

## 25. Not verified

- **Uniswap v4 behaviour** as used in section 15 (taking ETH inside swap callbacks, a nested swap in
  `afterSwap`, sign conventions of the returned deltas, blocking liquidity removal, `noSelfCall`) was
  checked against `Hooks.sol` on the `main` branch of v4-core as fetched on 2026-12-11, not against the
  deployed bytecode and not by execution. Fork tests are mandatory. The pool-manager address was read from
  Uniswap's deployments page; the WETH address is from memory.
- **EIP-2935** (address, 8191-block window, revert out of range) and **EIP-7883** (`MODEXP` price) were read
  from eips.ethereum.org on 2026-12-11; that they are active on mainnet is assumed from the fork schedule,
  not checked on-chain.
- **Gas**: the lock check is measured on a prototype under forge's `osaka` rules; the rest of `mint` and the
  other functions are opcode-level estimates.
- **Number-theory statements** in 6.1 (density of strong pseudoprimes, the 13-base bound, curve-order
  statistics) are quoted from the literature from memory, not re-derived. The measured counter counts
  (section 18) agree with the `1.575·b` estimate.
- **Hardware calibration** rests on one Apple M6 machine under load (`miner/BENCHMARK.md`); no Windows,
  Android or older hardware was measured. WebGPU numbers are from one GPU.
- **Order-search cost** is counted in group operations in a Python model; it has not been implemented or
  timed in the wasm engine.
- **Simulation** limits of the A5 report apply (always-online miners, no demand or gas model, 2–3 seeds,
  runs of 2–14 days). The launch runs assume a particular pre-solving behaviour.
- **Reference unknowns** listed in `docs/REFERENCE.md` section 10 remain unknown; each one touching this
  design is resolved explicitly in section 24.
- The 217 primes were re-read from `curves/table.json`; the full independent re-verification of that table
  (`verify.py --minimal` above 80 bits) was not completed by its author, but only primality and shape of
  `p` matter now, and those are checked by the fast path.

---

## 26. Open points for the owner

Only decisions a human has to make. Each has a recommendation.

1. **Seed source and block builders.** The hash of the block after the mint can be ground by that block's
   builder, so a miner who is or pays a builder can choose traits (13.5). Alternative: take the RANDAO value
   of block `B + 2` instead, proven at reveal time with that block's header; a proposer can then bias one
   bit at the cost of a block. It adds a header parser, about 30k gas per reveal and a dependency on someone
   supplying the header. *Recommendation:* keep the block hash for v1 as decided — traits have no role in
   rent, burn or price, and there are no one-of-ones — unless the chosen art has a top rarity tier valuable
   enough to interest a builder; decide together with the art direction.
2. **Deployment parameters:** `LAUNCH_ETH` and `GENESIS_SUPPLY` (reference: 5 ETH and 1 000 000 TOKEN, i.e.
   0.000005 ETH per TOKEN), `PROJECT` address, `MINT_START`, names and symbols. *Recommendation:* reference
   pool values; `PROJECT` a multisig (it can never be changed); `MINT_START` at least 24 h after the
   contracts and the miner are public, so that preparation is open to everyone.
3. **START_BITS = 54 and LAUNCH_BITS = 86.** Both rest on one machine's benchmark and on simulated crowds
   (21.3, 21.4). 54 slows a very small network (under about 50 cores) from roughly 2 000 tokens on; 48
   would not, at the price of a floor that means nothing early. *Recommendation:* 54 and 86; before locking,
   run the miner benchmark on two or three ordinary devices (a mid-range Windows laptop, a phone) and move
   START by ±2 if "one core, about 10 s" is off.
4. **Frozen economy numbers.** The reference's owner changed the trade fee (2.5 % → 5 %), the project share
   (30 % → 25 %) and the buyback cap (three times) after launch; here they are final. `CAP_PER_BLOCK`
   interacts with pool depth: 0.04 ETH is 0.8 % of a 5 ETH pool. *Recommendation:* keep 5 %, 25 %, 1 % and
   set `CAP_PER_BLOCK = LAUNCH_ETH / 125` if the pool is not 5 ETH.
5. **Immutable renderer.** With no owner the renderer address cannot be changed, so the art contract must
   be complete and correct before the collection is deployed; a rendering bug would be permanent.
   *Recommendation:* accept, and make "JS and Solidity output identical on a large seed set" a hard gate
   before deployment. (A changeable-then-frozen renderer would be an owner power and contradicts decision 3.)
6. **Idle relief.** Kept from the plan (two bits after an idle hour). It only matters when the network
   cannot afford the floor, and it lets patient miners mint at half work then. *Recommendation:* keep; say
   so if you would rather have a hard floor.
7. **Mint cost.** About 0.3–0.35M gas per mint (section 20), roughly twice the reference, because the
   contract now proves the curve's order. *Recommendation:* accept; it is the price of removing the
   precomputation attack.
