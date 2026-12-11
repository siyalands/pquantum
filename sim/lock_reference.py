"""
Executable reference of the per-lock curve scheme in docs/SPEC.md (sections 5-8), written to
(a) check the scheme end to end, (b) measure what the order search costs a miner, and
(c) emit cross-check vectors for the contracts and the miner.

    python3 lock_reference.py selftest          # keccak vectors, derivation, verifier, negatives (~1 min)
    python3 lock_reference.py stats             # order-search cost per level -> results/v6_order_search.md
    python3 lock_reference.py vectors           # -> results/lock_vectors.json
    python3 lock_reference.py instance LEVEL MINER SERIAL   # print one solvable instance as JSON
    python3 lock_reference.py check FILE        # re-verify a vectors file with the reference verifier

Python standard library only. If cypari2 is importable (curves/.venv has it) point counting above
~64 bits uses PARI's ellcard instead of the pure-Python baby-step giant-step; results are identical.

Everything normative is in SPEC.md; if this file and SPEC.md disagree, SPEC.md wins and this file
has a bug. The canonical vector generator for the repository is curves/vectors.py, which must
reproduce results/lock_vectors.json byte for byte once it implements SPEC.md.
"""
from __future__ import annotations

import json
import math
import os
import random
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# ----------------------------------------------------------------------------- keccak-256
_RC = [0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000,
       0x000000000000808B, 0x0000000080000001, 0x8000000080008081, 0x8000000000008009,
       0x000000000000008A, 0x0000000000000088, 0x0000000080008009, 0x000000008000000A,
       0x000000008000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003,
       0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
       0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008]
_ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]]
_M = (1 << 64) - 1


def _f1600(A):
    for rc in _RC:
        C = [A[x][0] ^ A[x][1] ^ A[x][2] ^ A[x][3] ^ A[x][4] for x in range(5)]
        D = [C[(x - 1) % 5] ^ (((C[(x + 1) % 5] << 1) | (C[(x + 1) % 5] >> 63)) & _M) for x in range(5)]
        A = [[A[x][y] ^ D[x] for y in range(5)] for x in range(5)]
        B = [[0] * 5 for _ in range(5)]
        for x in range(5):
            for y in range(5):
                r = _ROT[x][y]
                v = A[x][y]
                B[y][(2 * x + 3 * y) % 5] = ((v << r) | (v >> (64 - r))) & _M if r else v
        A = [[B[x][y] ^ ((~B[(x + 1) % 5][y]) & B[(x + 2) % 5][y]) for y in range(5)] for x in range(5)]
        A[0][0] ^= rc
    return A


def keccak256(data: bytes) -> bytes:
    rate = 136
    msg = bytearray(data)
    msg.append(0x01)
    while len(msg) % rate:
        msg.append(0)
    msg[-1] |= 0x80
    A = [[0] * 5 for _ in range(5)]
    for off in range(0, len(msg), rate):
        for i in range(rate // 8):
            A[i % 5][i // 5] ^= int.from_bytes(msg[off + 8 * i: off + 8 * i + 8], "little")
        A = _f1600(A)
    out = b"".join(A[i % 5][i // 5].to_bytes(8, "little") for i in range(4))
    return out


def w(x) -> bytes:
    """One ABI word."""
    if isinstance(x, bytes):
        assert len(x) == 32
        return x
    return int(x).to_bytes(32, "big")


def H(*words) -> bytes:
    """keccak256(abi.encode(words...)) for static 32-byte words."""
    return keccak256(b"".join(w(x) for x in words))


def Hi(*words) -> int:
    return int.from_bytes(H(*words), "big")


# ----------------------------------------------------------------------------- constants (SPEC 4)
def tag(s: str) -> bytes:
    return keccak256(s.encode("ascii"))


TAG_ROOT = tag("lock.v1.root")
TAG_B = tag("lock.v1.b")
TAG_G = tag("lock.v1.g")
TAG_P = tag("lock.v1.p")
TAG_MR = tag("lock.v1.mr")
TAG_COMMIT = tag("lock.v1.commit")
TAG_SEED = tag("lock.v1.seed")
TAG_SEED_FALLBACK = tag("lock.v1.seed.fallback")
MR_ROUNDS = 16
EMBED_MAX = 32
MIN_BITS, MAX_BITS = 40, 256

_PRIMES = None


def prime_of(level: int) -> int:
    global _PRIMES
    if _PRIMES is None:
        t = json.load(open(os.path.join(ROOT, "curves", "table.json")))
        _PRIMES = {c["bits"]: int(c["p"]) for c in t["curves"]}
    return _PRIMES[level]


# ----------------------------------------------------------------------------- curve arithmetic (affine, a = -3)
def ec_add(P, Q, p):
    if P is None:
        return Q
    if Q is None:
        return P
    x1, y1 = P
    x2, y2 = Q
    if x1 == x2:
        if (y1 + y2) % p == 0:
            return None
        lam = (3 * x1 * x1 - 3) * pow(2 * y1, -1, p) % p
    else:
        lam = (y2 - y1) * pow(x2 - x1, -1, p) % p
    x3 = (lam * lam - x1 - x2) % p
    return (x3, (lam * (x1 - x3) - y1) % p)


def ec_neg(P, p):
    return None if P is None else (P[0], (-P[1]) % p)


def ec_mul(k, P, p):
    R = None
    while k:
        if k & 1:
            R = ec_add(R, P, p)
        P = ec_add(P, P, p)
        k >>= 1
    return R


# ----------------------------------------------------------------------------- SPEC 5: derivation
def lock_root(chain_id, collection, miner, level, serial, counter) -> bytes:
    return H(TAG_ROOT, chain_id, int(collection, 16), int(miner, 16), level, serial, counter)


def curve_b(root: bytes, p: int) -> int:
    return Hi(TAG_B, root) % p


def b_ok(b, p):
    return b != 0 and b != 2 and b != p - 2


def hash_to_curve(t: bytes, root: bytes, b: int, p: int):
    """Returns (x, y, increments)."""
    x = Hi(t, root) % p
    i = 0
    while True:
        rhs = (x * x * x - 3 * x + b) % p
        y = pow(rhs, (p + 1) // 4, p)
        if y * y % p == rhs:
            return x, y, i
        x = (x + 1) % p
        i += 1


# ----------------------------------------------------------------------------- SPEC 6: order proof
def mr_base(n, i):
    return 2 + Hi(TAG_MR, n, i) % (n - 3)


def is_prime_spec(n: int) -> bool:
    """Miller-Rabin exactly as the contract runs it (n odd, n > 4 guaranteed by the caller)."""
    if n < 5 or n % 2 == 0:
        return False
    d, s = n - 1, 0
    while d % 2 == 0:
        d //= 2
        s += 1
    for i in range(MR_ROUNDS):
        x = pow(mr_base(n, i), d, n)
        if x == 1 or x == n - 1:
            continue
        ok = False
        for _ in range(s - 1):
            x = x * x % n
            if x == n - 1:
                ok = True
                break
        if not ok:
            return False
    return True


def hasse_ok(n, p):
    t = n - (p + 1) if n > p + 1 else (p + 1) - n
    u, r = t >> 1, t & 1
    return u < (1 << 128) and u * (u + r) < p


def embed_ok(n, p):
    x = 1
    pm = p % n
    for _ in range(EMBED_MAX):
        x = x * pm % n
        if x == 1:
            return False
    return True


def verify(chain_id, collection, miner, level, serial, counter, n, k):
    """Mirror of the contract's lock check. Returns (error_or_None, detail, data)."""
    if not (MIN_BITS <= level <= MAX_BITS):
        return "BadLevel", "level", None
    p = prime_of(level)
    root = lock_root(chain_id, collection, miner, level, serial, counter)
    b = curve_b(root, p)
    if not b_ok(b, p):
        return "BadCurve", "b degenerate", None
    if n % 2 == 0 or n == p or not hasse_ok(n, p):
        return "BadOrder", "parity / anomalous / Hasse", None
    if not (0 < k < n):
        return "BadSolution", "k out of range", None
    if not embed_ok(n, p):
        return "BadOrder", "embedding degree", None
    if not is_prime_spec(n):
        return "BadOrder", "not prime", None
    gx, gy, gi = hash_to_curve(TAG_G, root, b, p)
    if ec_mul(n, (gx, gy), p) is not None:
        return "BadOrder", "n*G != O", None
    px, py, pi = hash_to_curve(TAG_P, root, b, p)
    if ec_mul(k, (gx, gy), p) != (px, py):
        return "BadSolution", "k*G != P", None
    commit = H(TAG_COMMIT, root, k)
    return None, "ok", dict(p=p, root=root, b=b, gx=gx, gy=gy, g_tries=gi, px=px, py=py, p_tries=pi, commit=commit)


def seed_from(commit: bytes, blockhash: bytes) -> bytes:
    return H(TAG_SEED, commit, blockhash)


def seed_fallback(commit: bytes) -> bytes:
    return H(TAG_SEED_FALLBACK, commit)


# ----------------------------------------------------------------------------- miner side: order search
def is_prime_fast(n):
    if n < 2:
        return False
    for q in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % q == 0:
            return n == q
    d, s = n - 1, 0
    while d % 2 == 0:
        d //= 2
        s += 1
    rnd = random.Random(n)
    for a in [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41] + [rnd.randrange(2, n - 1) for _ in range(16)]:
        x = pow(a % n, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = x * x % n
            if x == n - 1:
                break
        else:
            return False
    return True


def _polmulmod(f, g, b, p):
    """Product of two polynomials of degree < 3 modulo x^3 - 3x + b."""
    c = [0] * 5
    for i, fi in enumerate(f):
        if fi:
            for j, gj in enumerate(g):
                c[i + j] += fi * gj
    # x^3 = 3x - b ; x^4 = 3x^2 - bx
    c[2] += 3 * c[4]
    c[1] += -b * c[4] + 3 * c[3]
    c[0] += -b * c[3]
    return [c[0] % p, c[1] % p, c[2] % p]


def has_two_torsion(b, p):
    """True iff x^3 - 3x + b has a root in F_p, i.e. the group order is even."""
    r = [1, 0, 0]
    base = [0, 1, 0]
    e = p
    while e:
        if e & 1:
            r = _polmulmod(r, base, b, p)
        base = _polmulmod(base, base, b, p)
        e >>= 1
    g = [r[0] % p, (r[1] - 1) % p, r[2] % p]            # x^p - x mod f
    f = [b % p, (-3) % p, 0, 1]

    def trim(a):
        while a and a[-1] == 0:
            a = a[:-1]
        return a

    def rem(A, B):
        A = list(A)
        inv = pow(B[-1], -1, p)
        while len(A) >= len(B):
            q = A[-1] * inv % p
            sh = len(A) - len(B)
            for i in range(len(B)):
                A[i + sh] = (A[i + sh] - q * B[i]) % p
            A = trim(A)
        return A

    A, B = trim(f), trim(g)
    while B:
        A, B = B, rem(A, B)
    return len(A) > 1                                   # gcd(f, x^p - x) has degree >= 1


_pari = None


def _try_pari():
    global _pari
    if _pari is None:
        try:
            import cypari2
            _pari = cypari2.Pari()
            _pari.allocatemem(512 * 1024 * 1024, silent=True)
        except Exception:
            _pari = False
    return _pari


def count_bsgs(b, p, rnd, ops):
    """Returns a value m in the Hasse interval with m*Q = O for a random point Q (the group order
    whenever that order is prime), by baby-step giant-step. ops[0] counts group operations."""
    while True:
        x = rnd.randrange(p)
        rhs = (x * x * x - 3 * x + b) % p
        y = pow(rhs, (p + 1) // 4, p)
        if y * y % p == rhs and y != 0:
            Q = (x, y)
            break
    W = 2 * math.isqrt(p) + 2
    m = max(2, math.isqrt(W // 2) + 1)
    baby = {}
    T = None
    for j in range(0, m + 1):                      # j*Q, j = 0..m ; key on x (covers +-j)
        if T is None:
            baby[None] = 0
        else:
            baby.setdefault(T[0], j)
        T = ec_add(T, Q, p)
        ops[0] += 1
    S = ec_mul(2 * m + 1, Q, p)
    R = ec_mul(p + 1, Q, p)                         # want t with t*Q = R, |t| <= W
    ops[0] += 2 * p.bit_length()
    imax = W // (2 * m + 1) + 1
    Sneg = ec_neg(S, p)
    up, dn = R, R
    for i in range(0, imax + 1):
        for sign, pt in ((1, up), (-1, dn)):
            if i == 0 and sign == -1:
                continue
            key = None if pt is None else pt[0]
            if key in baby:
                j = baby[key]
                for jj in (j, -j):
                    t = sign * i * (2 * m + 1) + jj     # pt = R - sign*i*S = jj*Q  ->  t = sign*i*(2m+1) + jj
                    if ec_mul(abs(jj), Q if jj >= 0 else ec_neg(Q, p), p) == pt:
                        cand = p + 1 - t
                        if ec_mul(cand, Q, p) is None:
                            return cand
        up = ec_add(up, Sneg, p)
        dn = ec_add(dn, S, p)
        ops[0] += 2
    return None


def curve_order(b, p, rnd, ops, use_pari=True):
    P = _try_pari() if use_pari else False
    if P and p.bit_length() > 60:
        return int(P.ellcard(P.ellinit([P.Mod(-3, p), P.Mod(b, p)])))
    return count_bsgs(b, p, rnd, ops)


def find_counter(chain_id, collection, miner, level, serial, start=0, use_pari=True, stats=None):
    """Smallest counter >= start whose curve passes every check of SPEC 6. Returns (counter, n)."""
    p = prime_of(level)
    rnd = random.Random((level << 32) ^ serial)
    c = start
    ops = [0]
    tried = sieved = 0
    while True:
        root = lock_root(chain_id, collection, miner, level, serial, c)
        b = curve_b(root, p)
        tried += 1
        if b_ok(b, p):
            if has_two_torsion(b, p):
                sieved += 1
            else:
                n = curve_order(b, p, rnd, ops, use_pari)
                if n is not None and n != p and hasse_ok(n, p) and is_prime_fast(n) and embed_ok(n, p):
                    if stats is not None:
                        stats.update(tried=tried, sieved=sieved, counted=tried - sieved, ops=ops[0])
                    return c, n
        c += 1


# ----------------------------------------------------------------------------- miner side: solve (small levels only)
def solve_dlog(G, P, n, p, seed=1):
    """Pollard rho with distinguished points, pure Python. Fine up to ~48 bits."""
    rnd = random.Random(seed)
    r = 32
    jumps = []
    for _ in range(r):
        c, d = rnd.randrange(1, n), rnd.randrange(1, n)
        jumps.append((ec_add(ec_mul(c, G, p), ec_mul(d, P, p), p), c, d))
    dp_bits = max(0, (n.bit_length() // 2) - 12)
    mask = (1 << dp_bits) - 1
    table = {}
    walks = []
    for _ in range(64):
        a, bb = rnd.randrange(1, n), rnd.randrange(1, n)
        walks.append([ec_add(ec_mul(a, G, p), ec_mul(bb, P, p), p), a, bb])
    while True:
        for wk in walks:
            W, a, bb = wk
            if W is None:
                a, bb = rnd.randrange(1, n), rnd.randrange(1, n)
                wk[:] = [ec_add(ec_mul(a, G, p), ec_mul(bb, P, p), p), a, bb]
                continue
            J, c, d = jumps[W[0] % r]
            W = ec_add(W, J, p)
            a = (a + c) % n
            bb = (bb + d) % n
            wk[:] = [W, a, bb]
            if W is not None and (W[0] & mask) == 0:
                if W in table:
                    a2, b2 = table[W]
                    if (bb - b2) % n:
                        k = (a2 - a) * pow(bb - b2, -1, n) % n
                        if ec_mul(k, G, p) == P:
                            return k
                    a, bb = rnd.randrange(1, n), rnd.randrange(1, n)
                    wk[:] = [ec_add(ec_mul(a, G, p), ec_mul(bb, P, p), p), a, bb]
                else:
                    table[W] = (a, bb)


# ----------------------------------------------------------------------------- vectors
CHAIN_ID = 1
COLLECTION = "0x00000000000000000000000000000000000c0117"
MINERS = ["0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
          "0x000000000000000000000000000000000000dEaD"]
EXAMPLE_BLOCKHASH = keccak256(b"example block hash")


def hx(x):
    if isinstance(x, bytes):
        return "0x" + x.hex()
    return hex(x)


def make_vector(level, miner, serial, k=None, use_pari=True, start=0, solve=True):
    st = {}
    counter, n = find_counter(CHAIN_ID, COLLECTION, miner, level, serial, start=start, use_pari=use_pari, stats=st)
    p = prime_of(level)
    root = lock_root(CHAIN_ID, COLLECTION, miner, level, serial, counter)
    b = curve_b(root, p)
    gx, gy, gi = hash_to_curve(TAG_G, root, b, p)
    px, py, pi = hash_to_curve(TAG_P, root, b, p)
    v = dict(level=level, miner=miner, serial=serial, counter=counter, p=hx(p), root=hx(root), b=hx(b),
             Gx=hx(gx), Gy=hx(gy), gIncrements=gi, Px=hx(px), Py=hx(py), pIncrements=pi, n=hx(n))
    if k is None and solve and level <= 48:
        k = solve_dlog((gx, gy), (px, py), n, p)
    if k is not None:
        err, detail, data = verify(CHAIN_ID, COLLECTION, miner, level, serial, counter, n, k)
        assert err is None, (err, detail)
        commit = data["commit"]
        v.update(k=hx(k), commit=hx(commit), blockhash=hx(EXAMPLE_BLOCKHASH),
                 seed=hx(seed_from(commit, EXAMPLE_BLOCKHASH)), seedFallback=hx(seed_fallback(commit)),
                 expect="ok")
    else:
        v.update(k=None, expect="order-ok")
    return v, st


def composite_order_case(level, miner, serial, use_pari=True):
    """A counter whose curve has composite order N (no 2-torsion, so N is odd): submitting the true
    order passes Hasse and N*G = O and must be rejected by the primality test alone."""
    p = prime_of(level)
    rnd = random.Random(99)
    ops = [0]
    c = 0
    while True:
        root = lock_root(CHAIN_ID, COLLECTION, miner, level, serial, c)
        b = curve_b(root, p)
        if b_ok(b, p) and not has_two_torsion(b, p):
            P = _try_pari() if use_pari else False
            if P:
                N = int(P.ellcard(P.ellinit([P.Mod(-3, p), P.Mod(b, p)])))
            else:
                N = None
                m = count_bsgs(b, p, rnd, ops)
                if m is not None and not is_prime_fast(m):
                    # m*Q = O in the Hasse interval; accept as the order only if G is killed too
                    gx, gy, _ = hash_to_curve(TAG_G, root, b, p)
                    if ec_mul(m, (gx, gy), p) is None:
                        N = m
            if N is not None and not is_prime_fast(N):
                gx, gy, _ = hash_to_curve(TAG_G, root, b, p)
                assert ec_mul(N, (gx, gy), p) is None and hasse_ok(N, p)
                return c, N
        c += 1


def negatives(v):
    """Rejected variants of a full vector. Each: the calldata fields that change and the expected error."""
    level, miner, serial, counter = v["level"], v["miner"], v["serial"], v["counter"]
    n, k, p = int(v["n"], 16), int(v["k"], 16), int(v["p"], 16)
    out = []

    def add(name, **ch):
        f = dict(miner=miner, level=level, serial=serial, counter=counter, n=n, k=k)
        f.update(ch)
        err, detail, _ = verify(CHAIN_ID, COLLECTION, f["miner"], f["level"], f["serial"], f["counter"], f["n"], f["k"])
        assert err is not None, name
        out.append(dict(name=name, miner=f["miner"], level=f["level"], serial=f["serial"], counter=f["counter"],
                        n=hx(f["n"]), k=hx(f["k"]), expect=err, detail=detail))

    add("wrong k", k=k + 1 if k + 1 < n else k - 1)
    add("k not reduced (k + n)", k=k + n)
    add("k = 0", k=0)
    add("stolen calldata (other sender)", miner=MINERS[1] if miner != MINERS[1] else MINERS[0])
    add("other serial", serial=serial + 1)
    q = n + 2
    while not (is_prime_fast(q) and hasse_ok(q, p)):
        q += 2
    add("another prime in the Hasse interval", n=q)
    add("even n", n=n + 1)
    add("n = p (anomalous claim)", n=p)
    add("n outside the Hasse interval", n=n + 4 * math.isqrt(p) + 9 | 1)
    cc, N = composite_order_case(level, miner, serial)
    add("odd composite n in the Hasse interval with n*G = O (true order of that curve)", counter=cc, n=N, k=1)
    return out


def cmd_vectors():
    t0 = time.time()
    full, order_only = [], []
    extra = {}
    kfile = os.path.join(HERE, "results", "lock_vectors_k.json")     # solutions found by the miner engine
    if os.path.exists(kfile):
        extra = json.load(open(kfile))
    plan = [(40, MINERS[0], 0), (40, MINERS[1], 0), (40, MINERS[0], 1), (41, MINERS[2], 0), (44, MINERS[0], 0),
            (48, MINERS[1], 7), (54, MINERS[0], 0), (54, MINERS[2], 3), (64, MINERS[0], 0)]
    for level, miner, serial in plan:
        key = f"{level}:{miner}:{serial}"
        k = int(extra[key], 16) if key in extra else None
        v, st = make_vector(level, miner, serial, k=k)
        (full if v["k"] else order_only).append(v)
        print(level, miner[:8], serial, "counter", v["counter"], "k" if v["k"] else "-", f"{time.time() - t0:.0f}s", flush=True)
    if _try_pari():
        for level in (72, 80, 90, 96, 128, 160, 192, 255, 256):
            v, st = make_vector(level, MINERS[0], 0)
            order_only.append(v)
            print(level, "order-only counter", v["counter"], flush=True)
    neg = []
    for v in full[:1] + [x for x in full if x["level"] == 48][:1]:
        neg += negatives(v)
    doc = dict(format="lock-vectors", version=1, spec="docs/SPEC.md sections 5-8 and 13",
               chainId=CHAIN_ID, collection=COLLECTION,
               tags={k: hx(v) for k, v in dict(TAG_ROOT=TAG_ROOT, TAG_B=TAG_B, TAG_G=TAG_G, TAG_P=TAG_P, TAG_MR=TAG_MR,
                                                TAG_COMMIT=TAG_COMMIT, TAG_SEED=TAG_SEED,
                                                TAG_SEED_FALLBACK=TAG_SEED_FALLBACK).items()},
               mrRounds=MR_ROUNDS, embedMax=EMBED_MAX,
               mrBasesExample=dict(n=full[0]["n"], bases=[hx(mr_base(int(full[0]["n"], 16), i)) for i in range(MR_ROUNDS)]),
               accepted=full, orderOnly=order_only, rejected=neg)
    path = os.path.join(HERE, "results", "lock_vectors.json")
    with open(path, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote", path, f"({len(full)} accepted, {len(order_only)} order-only, {len(neg)} rejected)")


def cmd_check(path):
    doc = json.load(open(path))
    for name in ("TAG_ROOT", "TAG_B", "TAG_G", "TAG_P", "TAG_MR", "TAG_COMMIT", "TAG_SEED", "TAG_SEED_FALLBACK"):
        assert doc["tags"][name] == hx(globals()[name]), name
    for v in doc["accepted"]:
        err, detail, d = verify(doc["chainId"], doc["collection"], v["miner"], v["level"], v["serial"], v["counter"],
                                int(v["n"], 16), int(v["k"], 16))
        assert err is None, (v, err, detail)
        assert hx(d["commit"]) == v["commit"] and hx(d["gx"]) == v["Gx"] and hx(d["py"]) == v["Py"]
        assert hx(seed_from(d["commit"], bytes.fromhex(v["blockhash"][2:]))) == v["seed"]
        assert hx(seed_fallback(d["commit"])) == v["seedFallback"]
    for v in doc["orderOnly"]:
        p = prime_of(v["level"])
        n = int(v["n"], 16)
        root = lock_root(doc["chainId"], doc["collection"], v["miner"], v["level"], v["serial"], v["counter"])
        b = curve_b(root, p)
        gx, gy, _ = hash_to_curve(TAG_G, root, b, p)
        assert hx(b) == v["b"] and hx(gx) == v["Gx"] and hx(gy) == v["Gy"]
        assert b_ok(b, p) and n % 2 == 1 and n != p and hasse_ok(n, p) and embed_ok(n, p) and is_prime_spec(n)
        assert ec_mul(n, (gx, gy), p) is None
    for v in doc["rejected"]:
        err, detail, _ = verify(doc["chainId"], doc["collection"], v["miner"], v["level"], v["serial"], v["counter"],
                                int(v["n"], 16), int(v["k"], 16))
        assert err == v["expect"], (v, err)
    print("ok:", len(doc["accepted"]), "accepted,", len(doc["orderOnly"]), "order-only,", len(doc["rejected"]), "rejected")


def cmd_stats():
    rows = []
    for level in (40, 44, 48, 52, 54, 56, 60, 64):
        tries, counted, ops = [], [], []
        reps = 12 if level <= 54 else 6
        t0 = time.time()
        for s in range(reps):
            st = {}
            find_counter(CHAIN_ID, COLLECTION, MINERS[0], level, 1000 + s, use_pari=False, stats=st)
            tries.append(st["tried"]); counted.append(st["counted"]); ops.append(st["ops"])
        p = prime_of(level)
        solve = math.sqrt(math.pi * p / 4)
        mt, mc, mo = sum(tries) / reps, sum(counted) / reps, sum(ops) / reps
        rows.append(f"| {level} | {reps} | {mt:.0f} | {1.575 * level:.0f} | {mc:.0f} | {mo / mc:,.0f} | {2.5 * p ** 0.25:,.0f} | "
                    f"{mo:,.0f} | {solve:,.0f} | {100 * mo / solve:.2f}% |")
        print(rows[-1], f"{time.time() - t0:.0f}s", flush=True)
    hdr = ("### V6 - cost of finding a prime-order curve (miner side), measured with sim/lock_reference.py\n\n"
           "Counters are tried in order; a curve with a 2-torsion point (even order) is discarded by a root test\n"
           "(about 2/3 of all curves); the rest are counted by baby-step giant-step over the Hasse interval.\n"
           "Group operations are affine additions; the solve column is sqrt(pi*p/4).\n\n"
           "| level | locks | counters tried (mean) | 1.575 x bits | curves counted (mean) | group ops per count | 2.5 x p^(1/4) | "
           "group ops per lock (mean) | group ops to solve | search / solve |\n|---|---|---|---|---|---|---|---|---|---|\n")
    ext = []
    for level in (72, 80, 90, 100, 128, 160, 192, 256):
        p = prime_of(level)
        o = (1.575 * level / 3) * 2.5 * p ** 0.25
        ext.append(f"| {level} | {1.575 * level:.0f} | {o:.3g} | {math.sqrt(math.pi * p / 4):.3g} | {100 * o / math.sqrt(math.pi * p / 4):.2g}% |")
    txt = (hdr + "\n".join(rows) + "\n\n### V6b - extrapolation (same method: tries = 1.575 x bits, one third counted, "
           "2.5 x p^(1/4) operations per count)\n\n| level | counters tried | group ops per lock | group ops to solve | search / solve |\n"
           "|---|---|---|---|---|\n" + "\n".join(ext) + "\n")
    with open(os.path.join(HERE, "results", "v6_order_search.md"), "w") as f:
        f.write(txt)
    print(txt)


def cmd_selftest():
    assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
    assert keccak256(b"abc").hex() == "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"
    assert keccak256(b"a" * 200).hex() == keccak256(b"a" * 200).hex()
    # brute-force point counts on a tiny prime validate the BSGS count and the 2-torsion test
    p = 10007
    assert p % 4 == 3
    rnd = random.Random(5)
    checked = 0
    for b in range(3, 400):
        cnt = 1
        for x in range(p):
            rhs = (x * x * x - 3 * x + b) % p
            if rhs == 0:
                cnt += 1
            elif pow(rhs, (p - 1) // 2, p) == 1:
                cnt += 2
        assert has_two_torsion(b, p) == (cnt % 2 == 0), b
        if is_prime_fast(cnt):
            assert count_bsgs(b, p, rnd, [0]) == cnt, (b, cnt)
            assert hasse_ok(cnt, p) and not hasse_ok(cnt + 2 * math.isqrt(p) + 2 * abs(cnt - p - 1) + 2, p)
            checked += 1
    assert checked >= 5, checked
    # Hasse test is exact: t^2 <= 4p
    for pp in (10007, prime_of(40), prime_of(64), prime_of(256)):
        r = math.isqrt(4 * pp)
        for t in (r - 1, r, r + 1, r + 2):
            for n in (pp + 1 + t, pp + 1 - t):
                assert hasse_ok(n, pp) == (t * t <= 4 * pp), (pp, t)
    v, st = make_vector(40, MINERS[0], 0, use_pari=False)
    assert v["expect"] == "ok"
    neg = negatives(v)
    print("selftest ok;", "40-bit vector counter", v["counter"], "tries", st, "; negatives:", [(x["name"], x["expect"]) for x in neg])


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "selftest"
    if cmd == "selftest":
        cmd_selftest()
    elif cmd == "stats":
        cmd_stats()
    elif cmd == "vectors":
        cmd_vectors()
    elif cmd == "check":
        cmd_check(sys.argv[2])
    elif cmd == "instance":
        level, miner, serial = int(sys.argv[2]), sys.argv[3], int(sys.argv[4])
        v, st = make_vector(level, miner, serial, solve=False)
        p = int(v["p"], 16)
        print(json.dumps(dict(key=f"{level}:{miner}:{serial}", counter=v["counter"], p=v["p"], a=hex(p - 3), b=v["b"],
                              gx=v["Gx"], gy=v["Gy"], n=v["n"], px=v["Px"], py=v["Py"])))
    else:
        raise SystemExit(__doc__)
