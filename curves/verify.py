#!/usr/bin/env python3
"""Independent checker for table.json / table.bin (and extras.json / vectors.json if present;
neither is kept in the repository any more).

Standard library only; imports nothing from generate.py and uses
different methods: Miller-Rabin instead of PARI's primality proofs, and the
group order is proven by  n prime  +  n*G = O  +  Hasse interval  instead of
point counting.

    python3 verify.py              # full check, no third-party code
    python3 verify.py --minimal    # additionally re-count every rejected
                                   # b-counter with PARI (needs cypari2; slow)
    python3 verify.py --minimal=40-96   # the same for a range of bit lengths

Exit status 0 only if every check passes.
"""
import hashlib
import json
import math
import os
import sys

DIR = os.path.dirname(os.path.abspath(__file__))
LO, HI = 40, 256
SMALL_PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71,
                73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131, 137, 139, 149, 151,
                157, 163, 167, 173]
errors = []


def check(cond, msg):
    if not cond:
        errors.append(msg)
    return cond


# ---------------------------------------------------------------- primality
def is_prime(m):
    """Miller-Rabin with the first 40 primes as bases (error < 4^-40 per number)."""
    if m < 2:
        return False
    for q in SMALL_PRIMES:
        if m == q:
            return True
        if m % q == 0:
            return False
    d, s = m - 1, 0
    while d & 1 == 0:
        d >>= 1
        s += 1
    for base in SMALL_PRIMES:
        x = pow(base, d, m)
        if x == 1 or x == m - 1:
            continue
        for _ in range(s - 1):
            x = x * x % m
            if x == m - 1:
                break
        else:
            return False
    return True


# ---------------------------------------------------------------- curve arithmetic
INF = None


def ec_add(P, Q, a, p):
    """Affine addition with modular inverses (slow, simple, obviously right)."""
    if P is INF:
        return Q
    if Q is INF:
        return P
    x1, y1 = P
    x2, y2 = Q
    if x1 == x2:
        if (y1 + y2) % p == 0:
            return INF
        lam = (3 * x1 * x1 + a) * pow(2 * y1, p - 2, p) % p
    else:
        lam = (y2 - y1) * pow((x2 - x1) % p, p - 2, p) % p
    x3 = (lam * lam - x1 - x2) % p
    return x3, (lam * (x1 - x3) - y1) % p


def ec_mul(k, P, a, p):
    """Right-to-left binary ladder."""
    R = INF
    while k > 0:
        if k & 1:
            R = ec_add(R, P, a, p)
        P = ec_add(P, P, a, p)
        k >>= 1
    return R


def on_curve(P, a, b, p):
    x, y = P
    return 0 <= x < p and 0 <= y < p and (y * y - (x * x * x + a * x + b)) % p == 0


# ---------------------------------------------------------------- hashes
def sha_int(seed, tag, bits, counter):
    s = seed + "|" + tag + "|" + str(bits) + "|" + str(counter)
    return int(hashlib.sha256(s.encode("ascii")).hexdigest(), 16)


_RC = [0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000,
       0x000000000000808B, 0x0000000080000001, 0x8000000080008081, 0x8000000000008009,
       0x000000000000008A, 0x0000000000000088, 0x0000000080008009, 0x000000008000000A,
       0x000000008000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003,
       0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
       0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008]
_ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61],
        [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]]
_M = (1 << 64) - 1


def keccak256(data):
    """Ethereum keccak-256 (original Keccak padding 0x01, not SHA-3's 0x06)."""
    rate = 136
    msg = bytearray(data) + b"\x01"
    msg += b"\x00" * (-len(msg) % rate)
    msg[-1] |= 0x80
    A = [[0] * 5 for _ in range(5)]
    for off in range(0, len(msg), rate):
        for i in range(rate // 8):
            A[i % 5][i // 5] ^= int.from_bytes(msg[off + 8 * i: off + 8 * i + 8], "little")
        for rnd in range(24):
            C = [A[x][0] ^ A[x][1] ^ A[x][2] ^ A[x][3] ^ A[x][4] for x in range(5)]
            for x in range(5):
                d = C[(x - 1) % 5] ^ (((C[(x + 1) % 5] << 1) | (C[(x + 1) % 5] >> 63)) & _M)
                for y in range(5):
                    A[x][y] ^= d
            B = [[0] * 5 for _ in range(5)]
            for x in range(5):
                for y in range(5):
                    r = _ROT[x][y]
                    v = A[x][y]
                    B[y][(2 * x + 3 * y) % 5] = ((v << r) | (v >> (64 - r))) & _M
            for x in range(5):
                for y in range(5):
                    A[x][y] = B[x][y] ^ (~B[(x + 1) % 5][y] & _M & B[(x + 2) % 5][y])
            A[0][0] ^= _RC[rnd]
    return b"".join(A[i % 5][i // 5].to_bytes(8, "little") for i in range(4))


# ---------------------------------------------------------------- table
def num(rec, name, tag):
    v = int(rec[name])
    check(str(v) == rec[name], "%s: %s is not a canonical decimal" % (tag, name))
    check(rec[name + "_hex"] == "0x%x" % v, "%s: %s_hex does not match %s" % (tag, name, name))
    return v


def verify_curve(rec, seed, bound):
    bits = rec["bits"]
    tag = "bits %d" % bits
    p, a, b = num(rec, "p", tag), num(rec, "a", tag), num(rec, "b", tag)
    gx, gy, n = num(rec, "Gx", tag), num(rec, "Gy", tag), num(rec, "n", tag)

    # field
    check(p.bit_length() == bits, tag + ": p does not have exactly `bits` bits")
    check(p % 4 == 3, tag + ": p != 3 mod 4")
    check(is_prime(p), tag + ": p is not prime")
    # derivation of p: recorded counter is the first one that yields a prime
    pc = rec["p_counter"]
    for c in range(pc + 1):
        cand = (sha_int(seed, "p", bits, c) >> (256 - bits)) | (1 << (bits - 1)) | 3
        if c < pc:
            if is_prime(cand):
                check(False, tag + ": earlier p counter %d already gives a prime" % c)
                break
        else:
            check(cand == p, tag + ": p is not derived from the seed")
    # curve coefficients
    check(a == p - 3, tag + ": a != p - 3")
    check(b == sha_int(seed, "b", bits, rec["b_counter"]) % p, tag + ": b is not derived from the seed")
    check(b != 0, tag + ": b == 0")
    check((4 * pow(a, 3, p) + 27 * b * b) % p != 0, tag + ": singular curve")
    # generator: smallest x >= 1 with a square right-hand side, canonical root
    G = (gx, gy)
    check(on_curve(G, a, b, p), tag + ": G is not on the curve")
    x = 1
    while pow((x * x * x + a * x + b) % p, (p - 1) // 2, p) not in (0, 1):
        x += 1
    check(x == gx, tag + ": Gx is not the smallest valid x >= 1")
    check(gy == pow((gx ** 3 + a * gx + b) % p, (p + 1) // 4, p), tag + ": Gy is not rhs^((p+1)/4)")
    check(gx < 256, tag + ": Gx does not fit in one byte")
    # group order: n prime, n*G = O, n in the Hasse interval and n > 4*sqrt(p).
    # The order of G is then exactly n; #E is a multiple of n inside an interval
    # of width 4*sqrt(p) < n around p+1, and n is the only such multiple.
    check(is_prime(n), tag + ": n is not prime")
    check(ec_mul(n, G, a, p) is INF, tag + ": n*G != O")
    check((n - p - 1) ** 2 <= 4 * p, tag + ": n is outside the Hasse interval")
    check(n * n > 16 * p, tag + ": n <= 4*sqrt(p), order argument fails")
    check(n != p, tag + ": anomalous curve (n == p)")
    check(n.bit_length() == bits, tag + ": n does not have exactly `bits` bits")
    # embedding degree
    t, pm = 1, p % n
    for k in range(1, bound + 1):
        t = t * pm % n
        if t == 1:
            check(False, tag + ": embedding degree %d <= %d" % (k, bound))
            break
    return p, a, b, gx, gy, n


def verify_extras(ex, p, n):
    tag = "extras bits %d" % ex["bits"]
    tw = 2 * p + 2 - n
    check(int(ex["twist_order"]) == tw, tag + ": twist order != 2p + 2 - n")
    for key, target in (("twist_factors", tw), ("n_minus_1_factors", n - 1)):
        f = ex[key]
        if f is None:
            continue
        prod = 1
        for q, e in f:
            check(is_prime(int(q)), tag + ": %s contains a non-prime" % key)
            prod *= int(q) ** e
        check(prod == target, tag + ": %s product mismatch" % key)
    if ex["twist_factors"] is not None:
        check(ex["twist_largest_prime_bits"] == max(int(q) for q, _ in ex["twist_factors"]).bit_length(),
              tag + ": twist_largest_prime_bits mismatch")
    if ex["embedding_degree"] is not None:
        k = int(ex["embedding_degree"])
        check(ex["n_minus_1_factors"] is not None, tag + ": embedding degree without factorisation")
        check((n - 1) % k == 0 and pow(p, k, n) == 1, tag + ": p^k != 1 mod n")
        for q, _ in ex["n_minus_1_factors"] or []:
            q = int(q)
            if k % q == 0:
                check(pow(p, k // q, n) != 1, tag + ": embedding degree is not minimal")
        check(ex["embedding_degree_bits"] == k.bit_length(), tag + ": embedding_degree_bits mismatch")


def verify_vectors(vec, params):
    count = 0
    for v in vec["scalar_mult"]:
        tag = "vector kG bits %d" % v["bits"]
        p, a, b, gx, gy, n = params[v["bits"]]
        k = num(v, "k", tag)
        P = (num(v, "Px", tag), num(v, "Py", tag))
        check(0 < k < n, tag + ": k out of range")
        check(ec_mul(k, (gx, gy), a, p) == P, tag + ": k*G != P")
        count += 1
    for v in vec["locks"]:
        tag = "vector lock bits %d %s" % (v["bits"], v["address"])
        p, a, b, gx, gy, n = params[v["bits"]]
        addr = bytes.fromhex(v["address"][2:])
        check(len(addr) == 20, tag + ": bad address")
        h = int.from_bytes(keccak256(addr), "big")
        x = h % p
        tries = 0
        while True:
            rhs = (x * x * x + a * x + b) % p
            y = pow(rhs, (p + 1) // 4, p)
            if y * y % p == rhs:
                break
            x = (x + 1) % p
            tries += 1
        check(v["increments"] == tries, tag + ": increments mismatch")
        check((num(v, "Px", tag), num(v, "Py", tag)) == (x, y), tag + ": lock point mismatch")
        k = num(v, "k", tag)
        check(0 < k < n, tag + ": k out of range")
        check(ec_mul(k, (gx, gy), a, p) == (x, y), tag + ": k*G != lock point")
        count += 1
    return count


def verify_minimal(table, lo, hi):
    """Optional: every b-counter below the recorded one must fail a criterion."""
    import cypari2
    from multiprocessing import Pool
    jobs = [(c, table["seed"], table["embedding_bound"])
            for c in reversed(table["curves"]) if lo <= c["bits"] <= hi]
    with Pool(max(1, (os.cpu_count() or 2) - 2)) as pool:
        for bits, bad in pool.imap_unordered(_minimal_one, jobs):
            check(bad is None, "bits %d: earlier b counter %s is acceptable" % (bits, bad))
            print("  bits %d: b-counter minimal" % bits, flush=True)


def _minimal_one(arg):
    rec, seed, bound = arg
    import cypari2
    P = cypari2.Pari()
    P.allocatemem(1 << 30, silent=True)
    bits, p = rec["bits"], int(rec["p"])
    a = p - 3
    for c in range(rec["b_counter"]):
        b = sha_int(seed, "b", bits, c) % p
        if b == 0 or (4 * pow(a, 3, p) + 27 * b * b) % p == 0:
            continue
        N = int(P.ellcard(P.ellinit([a, b], p)))
        if not is_prime(N) or N == p or N.bit_length() != bits:
            continue
        if any(pow(p, k, N) == 1 for k in range(1, bound + 1)):
            continue
        return bits, c
    return bits, None


def main():
    with open(os.path.join(DIR, "table.json")) as f:
        table = json.load(f)
    seed, bound = table["seed"], table["embedding_bound"]
    check(bound >= 100, "embedding bound below 100")
    curves = table["curves"]
    check([c["bits"] for c in curves] == list(range(LO, HI + 1)), "table does not cover bits 40..256 in order")
    params = {}
    for rec in curves:
        params[rec["bits"]] = verify_curve(rec, seed, bound)
    check(len(set(v[0] for v in params.values())) == len(params), "duplicate primes")
    print("curves checked: %d" % len(params))

    # binary blob, rebuilt here from the JSON
    with open(os.path.join(DIR, "table.bin"), "rb") as f:
        blob = f.read()
    size = table["bin_record_size"]
    check(size == 97 and len(blob) == size * len(curves), "table.bin has the wrong length")
    check(len(blob) + 1 <= 24576, "table.bin does not fit in one contract (EIP-170)")
    check(hashlib.sha256(blob).hexdigest() == table["bin_sha256"], "table.bin sha256 mismatch")
    for bits in range(LO, HI + 1):
        p, a, b, gx, gy, n = params[bits]
        r = blob[(bits - LO) * size:(bits - LO + 1) * size]
        ok = (int.from_bytes(r[0:32], "big") == p and int.from_bytes(r[32:64], "big") == b
              and r[64] == gx and int.from_bytes(r[65:97], "big") == gy)
        check(ok, "table.bin record for bits %d does not match table.json" % bits)
    print("table.bin: %d bytes, sha256 %s" % (len(blob), hashlib.sha256(blob).hexdigest()))
    print("table.bin keccak256 0x%s" % keccak256(blob).hex())

    path = os.path.join(DIR, "extras.json")
    if os.path.exists(path):
        with open(path) as f:
            ex = json.load(f)["curves"]
        for e in ex:
            verify_extras(e, params[e["bits"]][0], params[e["bits"]][5])
        tw = [e["twist_largest_prime_bits"] for e in ex if e["twist_largest_prime_bits"] is not None]
        ed = [e for e in ex if e["embedding_degree"] is not None]
        print("extras checked: %d (twist factored: %d, exact embedding degree: %d)" % (len(ex), len(tw), len(ed)))
        if ed:
            worst = min(ed, key=lambda e: e["embedding_degree_bits"] - e["bits"])
            print("  smallest embedding degree relative to n: bits %d has a %d-bit degree"
                  % (worst["bits"], worst["embedding_degree_bits"]))

    path = os.path.join(DIR, "vectors.json")
    if os.path.exists(path):
        check(keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
              "keccak256 self-test failed")
        with open(path) as f:
            print("vectors checked: %d" % verify_vectors(json.load(f), params))

    for arg in sys.argv[1:]:
        if arg.startswith("--minimal"):
            lo, hi = LO, HI
            if "=" in arg:
                lo, hi = (int(v) for v in arg.split("=")[1].split("-"))
            verify_minimal(table, lo, hi)
            print("b-counter minimality re-counted with PARI ellcard for bits %d..%d" % (lo, hi))

    if errors:
        print("\nFAIL: %d problem(s)" % len(errors))
        for e in errors[:50]:
            print("  - " + e)
        sys.exit(1)
    print("\nPASS: all checks passed for %d curves" % len(params))


if __name__ == "__main__":
    main()
