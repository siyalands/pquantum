#!/usr/bin/env python3
"""Deterministic generator for the ECDLP lock-curve table.

One curve  y^2 = x^3 + a*x + b  over F_p  per bit length 40..256, with
a = p - 3, prime group order, everything derived from SEED via SHA-256.
See README.md for the exact derivation. Point counting is PARI's SEA
(through cypari2); nothing here is hand-rolled.

Usage:
    .venv/bin/python generate.py            # writes table.json, table.bin, extras.json
    .venv/bin/python generate.py --jobs 4 --extras-timeout 0
"""
import argparse
import hashlib
import json
import os
import sys
import time
from multiprocessing import Pool

SEED = "ecdlp-lock-curves-v1"
MIN_BITS, MAX_BITS = 40, 256
EMBEDDING_BOUND = 1000          # reject if p^k == 1 (mod n) for some 1 <= k <= bound
RECORD_SIZE = 97                # p[32] b[32] Gx[1] Gy[32]
HERE = os.path.dirname(os.path.abspath(__file__))

_pari = None


def pari():
    global _pari
    if _pari is None:
        import cypari2
        _pari = cypari2.Pari()
        _pari.allocatemem(1 << 30, silent=True)
    return _pari


def H(tag, bits, counter):
    """SHA-256 of the ASCII string 'SEED|tag|bits|counter' as a big-endian integer."""
    msg = "%s|%s|%d|%d" % (SEED, tag, bits, counter)
    return int.from_bytes(hashlib.sha256(msg.encode("ascii")).digest(), "big")


def derive_p(bits):
    P = pari()
    c = 0
    while True:
        cand = (H("p", bits, c) >> (256 - bits)) | (1 << (bits - 1)) | 3
        if P.isprime(cand):         # proven primality (APRCL / ECPP)
            return cand, c
        c += 1


def embedding_ok(p, n):
    t = 1
    pm = p % n
    for _ in range(EMBEDDING_BOUND):
        t = t * pm % n
        if t == 1:
            return False
    return True


def derive_curve(bits, p):
    P = pari()
    a = p - 3
    c = 0
    while True:
        b = H("b", bits, c) % p
        ok = b != 0 and (4 * a * a * a + 27 * b * b) % p != 0
        if ok:
            E = P.ellinit([a, b], p)
            n = int(P.ellsea(E, 1))             # 0 = order has a small factor (early abort)
            if n != 0 and P.isprime(n):
                assert int(P.ellcard(E)) == n
                if n != p and n.bit_length() == bits and embedding_ok(p, n):
                    return a, b, n, c
        c += 1


def derive_G(p, a, b):
    """Smallest x >= 1 whose right-hand side is a square; y = rhs^((p+1)/4)."""
    x = 1
    while True:
        rhs = (x * x * x + a * x + b) % p
        y = pow(rhs, (p + 1) // 4, p)
        if y * y % p == rhs:
            return x, y
        x += 1


def extras(p, n, timeout):
    """Informational: twist order factorisation and exact embedding degree."""
    from cysignals.alarm import alarm, cancel_alarm, AlarmInterrupt
    P = pari()
    twist = 2 * p + 2 - n
    out = {"twist_order": str(twist), "twist_factors": None,
           "twist_largest_prime_bits": None,
           "n_minus_1_factors": None, "embedding_degree": None,
           "embedding_degree_bits": None}

    def fac(m):
        try:
            alarm(timeout)
            f = P.factorint(m)
            cancel_alarm()
        except AlarmInterrupt:
            return None
        except KeyboardInterrupt:
            cancel_alarm()
            return None
        primes = [int(x) for x in f[0]]
        exps = [int(x) for x in f[1]]
        assert all(P.isprime(q) for q in primes)
        return [[str(q), e] for q, e in zip(primes, exps)]

    tf = fac(twist)
    if tf is not None:
        out["twist_factors"] = tf
        out["twist_largest_prime_bits"] = max(int(q) for q, _ in tf).bit_length()
    nf = fac(n - 1)
    if nf is not None:
        out["n_minus_1_factors"] = nf
        k = n - 1
        for q, _ in nf:
            q = int(q)
            while k % q == 0 and pow(p, k // q, n) == 1:
                k //= q
        out["embedding_degree"] = str(k)
        out["embedding_degree_bits"] = k.bit_length()
    return out


def work(args):
    bits, extras_timeout = args
    t0 = time.time()
    p, pc = derive_p(bits)
    a, b, n, bc = derive_curve(bits, p)
    gx, gy = derive_G(p, a, b)
    assert gx < 256
    rec = {"bits": bits, "p_counter": pc, "b_counter": bc}
    for name, v in (("p", p), ("a", a), ("b", b), ("Gx", gx), ("Gy", gy), ("n", n)):
        rec[name] = str(v)
        rec[name + "_hex"] = hex(v)
    ex = None
    if extras_timeout > 0:
        ex = {"bits": bits}
        ex.update(extras(p, n, extras_timeout))
    return rec, ex, time.time() - t0


def pack(curves):
    blob = bytearray()
    for c in curves:
        blob += int(c["p"]).to_bytes(32, "big")
        blob += int(c["b"]).to_bytes(32, "big")
        blob += int(c["Gx"]).to_bytes(1, "big")
        blob += int(c["Gy"]).to_bytes(32, "big")
    assert len(blob) == RECORD_SIZE * len(curves)
    return bytes(blob)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    ap.add_argument("--extras-timeout", type=int, default=300,
                    help="seconds per factorisation for extras.json; 0 = skip")
    ap.add_argument("--out", default=HERE)
    args = ap.parse_args()

    t0 = time.time()
    jobs = [(bits, args.extras_timeout) for bits in range(MAX_BITS, MIN_BITS - 1, -1)]
    curves, ext = {}, {}
    with Pool(args.jobs) as pool:
        for rec, ex, dt in pool.imap_unordered(work, jobs):
            curves[rec["bits"]] = rec
            if ex is not None:
                ext[rec["bits"]] = ex
            print("bits %3d  p_ctr %4d  b_ctr %5d  %.1fs" %
                  (rec["bits"], rec["p_counter"], rec["b_counter"], dt), file=sys.stderr, flush=True)
    ordered = [curves[b] for b in range(MIN_BITS, MAX_BITS + 1)]
    blob = pack(ordered)
    table = {
        "seed": SEED,
        "hash": "SHA-256(ascii('<seed>|<tag>|<bits>|<counter>')), big-endian integer",
        "a_rule": "a = p - 3",
        "embedding_bound": EMBEDDING_BOUND,
        "bin_record_size": RECORD_SIZE,
        "bin_sha256": hashlib.sha256(blob).hexdigest(),
        "curves": ordered,
    }
    with open(os.path.join(args.out, "table.json"), "w") as f:
        json.dump(table, f, indent=1)
        f.write("\n")
    with open(os.path.join(args.out, "table.bin"), "wb") as f:
        f.write(blob)
    if ext:
        with open(os.path.join(args.out, "extras.json"), "w") as f:
            json.dump({"note": "informational, not used on-chain; null = factorisation "
                               "did not finish within the time limit",
                       "curves": [ext[b] for b in range(MIN_BITS, MAX_BITS + 1)]}, f, indent=1)
            f.write("\n")
    print("done: %d curves, %d-byte blob, %.1fs" % (len(ordered), len(blob), time.time() - t0),
          file=sys.stderr)


if __name__ == "__main__":
    main()
