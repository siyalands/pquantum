#!/usr/bin/env python3
"""Test tooling: differential vectors for the curve arithmetic and the Miller-Rabin test, computed with
the independent Python reference (affine arithmetic, sim/lock_reference.py). Deterministic.

    python3 tools/gen_arith_vectors.py           # from contracts/core -> test/fixtures/arith.json, mr.json
"""
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
CORE = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(CORE))
sys.path.insert(0, os.path.join(REPO, "sim"))
import lock_reference as ref  # noqa: E402

rnd = random.Random(20261211)


def random_point(b, p):
    while True:
        x = rnd.randrange(p)
        rhs = (x * x * x - 3 * x + b) % p
        y = pow(rhs, (p + 1) // 4, p)
        if y * y % p == rhs:
            return (x, y if rnd.random() < 0.5 else (-y) % p)


def arith():
    cases = []

    def add(p, b, G, k):
        R = ref.ec_mul(k, G, p)
        cases.append(dict(p=p, b=b, gx=G[0], gy=G[1], k=k, inf=R is None, rx=0 if R is None else R[0],
                          ry=0 if R is None else R[1]))

    for level in (40, 41, 47, 54, 64, 80, 96, 127, 128, 160, 192, 224, 255, 256):
        p = ref.prime_of(level)
        for _ in range(3):
            b = rnd.randrange(3, p - 2)
            G = random_point(b, p)
            ks = [0, 1, 2, 3, 4, 5, p, p - 1, p + 1, (1 << 256) - 1, 1 << 255, (1 << level) - 1]
            ks += [rnd.getrandbits(level) for _ in range(6)] + [rnd.getrandbits(256) for _ in range(2)]
            ks += [rnd.getrandbits(rnd.randrange(1, level)) for _ in range(4)]
            for k in ks:
                add(p, b, G, k)
    # points of order 2 (y = 0)
    for level in (40, 128, 256):
        p = ref.prime_of(level)
        for _ in range(2):
            x0 = rnd.randrange(p)
            b = (-(x0 * x0 * x0 - 3 * x0)) % p
            if b in (0, 2, p - 2):
                continue
            for k in (0, 1, 2, 3, 4, 5, 6, 7, rnd.getrandbits(level), rnd.getrandbits(256)):
                add(p, b, (x0, 0), k)
    # points of small odd order: the accumulator meets G and -G in the middle of the ladder
    p = ref.prime_of(40)
    found = {}
    while len(found) < 5:
        b = rnd.randrange(3, p - 2)
        ops = [0]
        N = ref.count_bsgs(b, p, rnd, ops)
        if N is None:
            continue
        for f in (3, 5, 7, 9, 11, 13, 15):
            if N % f == 0 and f not in found:
                for _ in range(8):
                    Q = ref.ec_mul(N // f, random_point(b, p), p)
                    if Q is not None and ref.ec_mul(f, Q, p) is None:
                        if all(ref.ec_mul(d, Q, p) is not None for d in range(1, f)):
                            found[f] = (b, Q)
                            break
    for f, (b, Q) in sorted(found.items()):
        for k in list(range(0, 4 * f + 2)) + [rnd.getrandbits(40) for _ in range(6)] + [rnd.getrandbits(256)]:
            add(p, b, Q, k)
    out = {key: [hex(c[key]) for c in cases] for key in ("p", "b", "gx", "gy", "k", "rx", "ry")}
    out["inf"] = [c["inf"] for c in cases]
    out["count"] = len(cases)
    out["smallOrders"] = sorted(found)
    return out


def next_prime(n):
    n |= 1
    while not ref.is_prime_fast(n):
        n += 2
    return n


def trial(n):
    if n < 2:
        return False
    i = 2
    while i * i <= n:
        if n % i == 0:
            return False
        i += 1
    return True


def mr():
    ns = {}

    def add(n, truth=None):
        t = ref.is_prime_fast(n) if truth is None else truth
        ns[n] = t

    for n in range(0, 400):
        add(n, trial(n))
    # strong pseudoprimes to many fixed bases, Carmichael numbers
    for n in (2047, 3277, 4033, 1373653, 25326001, 3215031751, 2152302898747, 3474749660383, 341550071728321,
              3825123056546413051, 318665857834031151167461, 3317044064679887385961981,
              561, 1105, 1729, 2465, 41041, 825265, 321197185, 5394826801, 232250619601, 9746347772161,
              1436697831295441, 60977817398996785, 7156857700403137441, 1791562810662585767521,
              87674969936234821377601, 6553130926752006031481761, 1590231231043178376951698401):
        add(n, False)
    # Chernick Carmichael numbers (6m+1)(12m+1)(18m+1)
    m = 1
    got = 0
    while got < 12:
        a, b, c = 6 * m + 1, 12 * m + 1, 18 * m + 1
        if ref.is_prime_fast(a) and ref.is_prime_fast(b) and ref.is_prime_fast(c):
            add(a * b * c, False)
            got += 1
            m = m * 37 + 5
        else:
            m += 1
    for bits in list(range(40, 257, 8)) + [41, 54, 63, 65, 127, 129, 255]:
        q = next_prime(rnd.getrandbits(bits) | (1 << (bits - 1)))
        if q.bit_length() <= 256:
            add(q, True)
        add(rnd.getrandbits(bits) | (1 << (bits - 1)) | 1)
        add(rnd.getrandbits(bits) | (1 << (bits - 1)))                      # often even
        h = bits // 2
        a = next_prime(rnd.getrandbits(h) | (1 << (h - 1)))
        c = next_prime(rnd.getrandbits(bits - h) | (1 << (bits - h - 1)))
        if (a * c).bit_length() <= 256:
            add(a * c, False)
            add(a * a, False)
        # (q1)(2 q1 - 1): the shape with the most Miller-Rabin liars (1/4 of the bases)
        t = rnd.getrandbits(h - 1) | (1 << (h - 2))
        while not (ref.is_prime_fast(t) and ref.is_prime_fast(2 * t - 1)):
            t += 1
        add(t * (2 * t - 1), False)
    for level in range(40, 257):
        add(ref.prime_of(level), True)
    add((1 << 256) - 1)
    add((1 << 256) - 189, True)                                             # largest 256-bit prime
    items = sorted(ns.items())
    for n, t in items:
        if n >= 5 and n % 2:
            assert ref.is_prime_spec(n) == t, n
    return dict(count=len(items), n=[hex(n) for n, _ in items], prime=[t for _, t in items])


def main():
    os.makedirs(os.path.join(CORE, "test", "fixtures"), exist_ok=True)
    for name, data in (("arith.json", arith()), ("mr.json", mr())):
        with open(os.path.join(CORE, "test", "fixtures", name), "w") as f:
            json.dump(data, f)
            f.write("\n")
        print("wrote", name, data["count"])


if __name__ == "__main__":
    main()
