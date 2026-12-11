# Lock curves

The proof of work is solving a discrete logarithm (`k·G = P`) on a small elliptic
curve. Difficulty is the bit length of the curve, so this folder holds one curve
for every bit length from 40 to 256 — 217 curves — all derived from one public
seed string so that anyone can regenerate the table bit for bit.

| File | What it is |
|---|---|
| `generate.py` | Deterministic generator (PARI/GP through `cypari2`) |
| `table.json` | The table: `bits, p, a, b, Gx, Gy, n` (decimal and hex) and the counters that produced them |
| `table.bin` | Packed blob for on-chain code storage (layout below) |
| `extras.json` | Informational: twist-order factorisation and exact embedding degree |
| `verify.py` | Independent checker, Python standard library only |
| `vectors.py`, `vectors.json` | Test vectors for the Solidity verifier and the miner |

## Curve shape

`y² = x³ + a·x + b` over `F_p` with

- `p` prime, exactly `bits` bits, `p ≡ 3 (mod 4)` (a square root is one modexp: `y = rhs^((p+1)/4)`);
- `a = p − 3` for every curve (the usual `a = −3`; it does not need to be stored and makes doubling cheaper);
- group order `n` prime (cofactor 1): every point on the curve is in the group, hash-to-curve needs no cofactor clearing, and every non-zero point generates;
- `n` also has exactly `bits` bits, so scalars and coordinates share one width and nothing overflows 256 bits at the top level;
- `n ≠ p` (not anomalous) and `p^k ≢ 1 (mod n)` for all `1 ≤ k ≤ 1000` (no small embedding degree; this also excludes supersingular curves);
- generator `G` = the point with the smallest `x ≥ 1` for which `x³ + ax + b` is a square, with `y = rhs^((p+1)/4) mod p` (the same root `lockOf` in `docs/seed/Lock.sol` picks).

Twist security is **not** a requirement (the contract always checks the curve
equation implicitly by deriving the lock point itself). The twist order and its
factorisation are recorded in `extras.json` for information.

## Derivation ("nothing up my sleeve")

```
SEED = "ecdlp-lock-curves-v1"
H(tag, bits, counter) = SHA-256( ASCII("SEED|tag|bits|counter") )  read as a big-endian 256-bit integer
                        e.g. the string  ecdlp-lock-curves-v1|p|40|0
```

For each `bits` in 40..256:

1. **Prime.** For `counter = 0, 1, 2, …`:
   `cand = (H("p", bits, counter) >> (256 − bits)) | 2^(bits−1) | 3`
   (top `bits` bits of the hash, top bit forced, low two bits forced so `cand ≡ 3 mod 4`).
   `p` is the first prime `cand`; the counter is stored as `p_counter`.
2. **Curve.** `a = p − 3`. For `counter = 0, 1, 2, …`: `b = H("b", bits, counter) mod p`.
   Skip if `b = 0` or `4a³ + 27b² ≡ 0`. Let `n = #E(F_p)`. Accept the first `b` for which
   `n` is prime, `n ≠ p`, `n` has exactly `bits` bits and `p^k ≢ 1 (mod n)` for `k = 1..1000`.
   The counter is stored as `b_counter`.
3. **Generator.** `Gx` = smallest `x ≥ 1` with `x³ + ax + b` a square mod `p`;
   `Gy = (Gx³ + a·Gx + b)^((p+1)/4) mod p`.

There are no other choices. The generator uses PARI's `isprime` (a primality
proof) for `p` and `n`, and PARI's SEA (`ellsea` with early abort, confirmed by
`ellcard` on the accepted curve) for point counting.

## Regenerate

```sh
cd curves
python3 -m venv .venv
.venv/bin/pip install cypari2==2.2.0      # ships PARI 2.15.4 in the wheel
.venv/bin/python generate.py               # table.json, table.bin, extras.json
.venv/bin/python vectors.py                # vectors.json
git diff --exit-code table.json table.bin  # must be unchanged
```

`generate.py --extras-timeout 0` skips the (slow, optional) factorisations and
produces only `table.json` and `table.bin`. Runtimes are in the last section.

## Verify

```sh
python3 verify.py             # no dependencies
.venv/bin/python verify.py --minimal   # also re-counts rejected candidates with PARI
```

`verify.py` shares no code with the generator. For every curve it checks:

- `p` has exactly `bits` bits, is prime (Miller–Rabin, 40 bases), `p ≡ 3 (mod 4)`;
- `p` is what the seed gives at `p_counter`, and no smaller counter gives a prime;
- `a = p − 3`, `b` is what the seed gives at `b_counter`, the curve is non-singular;
- `G` is on the curve, `Gx` is the smallest valid `x ≥ 1`, `Gy` is the canonical root;
- **group order without point counting:** `n` is prime, `n·G = O`, `|n − (p+1)| ≤ 2√p`
  and `n > 4√p`. The order of `G` is then exactly `n`, so `n` divides `#E`; `#E` lies in
  the Hasse interval, whose width `4√p` is smaller than `n`, so `#E = n`;
- `n ≠ p`, `n` has exactly `bits` bits, `p^k ≢ 1 (mod n)` for `k ≤ 1000`;
- `table.bin` equals the table re-packed from `table.json`, fits in one contract, hash matches;
- `extras.json`: listed factors are prime and multiply to the twist order / `n − 1`;
  the stated embedding degree is the exact multiplicative order of `p` mod `n`;
- `vectors.json`: every `k·G = P`, and every lock point is re-derived from the address
  with an independent keccak-256 and matches `k·G`.

What the default run can **not** show is that the rejected `b` counters below
`b_counter` really had to be rejected — that needs point counting. `--minimal`
does it with PARI's `ellcard` (full SEA, a different code path from the
generator's early-abort `ellsea`, but the same library). Re-running
`generate.py` and diffing is the equivalent check.

## `table.bin` layout

217 fixed-width records, record `i` is the curve with `bits = 40 + i`.
All integers are unsigned big-endian.

| Offset in record | Size | Field |
|---|---|---|
| 0 | 32 | `p` |
| 32 | 32 | `b` |
| 64 | 1 | `Gx` (always < 256 by construction; checked) |
| 65 | 32 | `Gy` |

Record size **97 bytes**, total **21 049 bytes**.

- `a` is not stored: `a = p − 3`.
- `n` is not stored: the contract never needs it (a solution is checked as `k·G == P`); the miner reads `n` from `table.json`.
- Stored SSTORE2-style (runtime code = `0x00 ‖ table.bin`, 21 050 bytes, under the 24 576-byte EIP-170 limit), the record for `bits` starts at code offset `1 + 97·(bits − 40)`.

Reading a record in Solidity:

```solidity
// off = 1 + 97 * (bits - 40)
assembly {
    let m := mload(0x40)
    extcodecopy(pointer, m, off, 97)
    p  := mload(m)
    b  := mload(add(m, 32))
    gx := byte(0, mload(add(m, 64)))
    gy := mload(add(m, 65))
}
a = p - 3;
```

With five full 32-byte fields the table would be 34 720 bytes and would not fit
in one contract; fixing `a = −3` and using the smallest-`x` generator is what
makes a single code blob possible.

## Test vectors (`vectors.json`)

- `scalar_mult`: for bits 40, 48, 56, 64, 80, 128, 256 a scalar
  `k = 1 + SHA-256("SEED|vector-k|bits") mod (n−1)` and `P = k·G`.
- `locks`: for every bit length 40..56 and three addresses (anvil accounts 0 and 1,
  and `0x…dEaD`): the lock point from `lockOf` —
  `x = keccak256(abi.encodePacked(address)) mod p`, `x ← x+1 (mod p)` until
  `x³+ax+b` is a square, `y = rhs^((p+1)/4)` — the number of increments, and the
  solved `k` with `k·G = lock`.

The final lock derivation will hash more fields. Only `lock_preimage()` in
`vectors.py` (and the matching two lines in `verify.py`'s `verify_vectors`) need
to change; then re-run `vectors.py`.

## Results of the committed run

- `table.bin`: 21 049 bytes, SHA-256 `b6ad4c69ff18ac3e54f7d07652611ab14df9ce67ce1e26dde948194f5d941114`,
  keccak-256 `0x446a4d513f0e1ce805a8b2473abea500828c4032cee9bb50f453b1c27b105b6b`.
- `generate.py`: about 8 minutes wall time on 10 workers of a 12-core Apple-silicon
  machine shared with other jobs (about 85 CPU-minutes; the factorisations for
  `extras.json` are a large part of it). Largest `b_counter`: 1547. Largest `Gx`: 9.
- `verify.py`: about 4 seconds, single core. `verify.py --minimal=40-80` passed (about 8 CPU-minutes).
  The full `--minimal` run over 81..256 was **not completed** for the committed table: it needs
  roughly 43 000 full SEA counts (several CPU-hours) and was stopped because the machine was shared.
  Run it, or simply re-run `generate.py` and diff, on an idle machine before relying on the table.
- `vectors.py`: about 5 minutes on 10 workers (the 56-bit logs dominate).
- `extras.json`: all 217 twist orders and all 217 `n − 1` were fully factored.
  Every exact embedding degree is within 8 bits of `n` (the smallest, relative to
  `n`, is a 195-bit degree on the 203-bit curve). Twists are, as expected for
  curves not selected for it, often weak: the largest prime factor of the twist
  order is as small as 18 bits (55-bit curve). This is harmless only as long as
  every implementation works with points that satisfy the curve equation, which
  `lockOf` guarantees by construction.
- Cross-check against `docs/seed/Lock.sol` (forge, outside this folder): all
  7 `mulCheck` vectors, all 51 `lockOf` / `verify` triples, and all 217 records
  read back from an SSTORE2-style deployment of `table.bin` with the snippet
  above pass. Note `Lock.sol` as written only compiles with `via_ir = true`
  ("stack too deep" in `verify` otherwise).

## Security properties and their limits

- **The contract cannot verify the group order.** On-chain there is no point
  counting; the contract trusts `table.bin`. That trust rests on reproducibility:
  the derivation above is fully specified, `verify.py` proves the order of every
  curve from first principles, and the blob hash can be compared with the deployed code.
- A curve with a smooth (non-prime) order would be far easier to break
  (Pohlig–Hellman). `n` prime with `n·G = O` in the Hasse interval rules that out.
- Anomalous curves (`n = p`, Smart's attack) and small embedding degree
  (MOV / Frey–Rück) are excluded. `extras.json` gives the exact embedding degree
  wherever `n − 1` could be factored.
- These curves are **deliberately weak**: a `bits`-bit curve costs about
  `0.886·√n ≈ 2^(bits/2)` group operations with Pollard rho. They protect nothing
  but the mining puzzle. Only the top sizes approach real-world strength.
- All locks of one level share one curve and one `G`, so precomputation
  (distinguished-point tables) amortises across locks. That is a property of the
  game design, not of the table.
- The verifier's primality test is probabilistic (Miller–Rabin, 40 fixed bases);
  the generator's is a proof. A composite passing both is not a realistic concern.
- The `mod p` reduction of a 256-bit hash is slightly biased for the largest
  curves; irrelevant here (there is no secret), noted for completeness.
- Freedom in the process: the seed string and the selection rules. The seed is a
  plain descriptive string and the rules are the minimal ones listed above.
