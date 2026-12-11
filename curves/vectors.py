#!/usr/bin/env python3
"""Test-vector generator: writes vectors.json from table.json.

  scalar_mult : for selected bit lengths, a scalar k and P = k*G.
  locks       : for bits 40..56, (address, lock point, solved k) with the lock
                point derived exactly as docs/seed/Lock.sol `lockOf` does.

To adapt when the lock derivation gains more fields, change only
`lock_preimage()` (the bytes fed to keccak256) -- everything else follows.

Discrete logs are solved with PARI's elllog (cypari2); keccak256 is the small
pure-Python implementation below (hashlib's sha3_256 is NOT Ethereum's keccak).

    .venv/bin/python vectors.py
"""
import hashlib
import json
import os
import sys
from multiprocessing import Pool

HERE = os.path.dirname(os.path.abspath(__file__))
SCALAR_BITS = [40, 48, 56, 64, 80, 128, 256]
LOCK_BITS = list(range(40, 57))
# anvil/hardhat default accounts 0 and 1, and the burn address
ADDRESSES = [
    "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    "0x000000000000000000000000000000000000dEaD",
]


def lock_preimage(address_bytes):
    """Bytes hashed to get the lock's starting x: abi.encodePacked(address)."""
    return address_bytes


# ---- keccak-256 (Ethereum variant), compact pure-Python implementation
def _keccak_f(s):
    rc = 1
    for _ in range(24):
        c = [s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20] for x in range(5)]
        for x in range(5):
            t = c[(x + 4) % 5] ^ _rol(c[(x + 1) % 5], 1)
            for y in range(0, 25, 5):
                s[x + y] ^= t
        x, y, cur = 1, 0, s[1]
        for t in range(24):
            x, y = y, (2 * x + 3 * y) % 5
            cur, s[x + 5 * y] = s[x + 5 * y], _rol(cur, ((t + 1) * (t + 2) // 2) % 64)
        for y in range(0, 25, 5):
            row = s[y:y + 5]
            for x in range(5):
                s[x + y] = row[x] ^ (~row[(x + 1) % 5] & row[(x + 2) % 5] & (2**64 - 1))
        for j in range(7):
            rc = ((rc << 1) ^ ((rc >> 7) * 0x71)) % 256
            if rc & 2:
                s[0] ^= 1 << ((1 << j) - 1)
    return s


def _rol(v, n):
    return ((v << n) | (v >> (64 - n))) & (2**64 - 1)


def keccak256(data):
    rate = 136
    m = bytearray(data) + b"\x01" + b"\x00" * ((-len(data) - 1) % rate)
    m[-1] |= 0x80
    s = [0] * 25
    for off in range(0, len(m), rate):
        for i in range(rate // 8):
            s[i] ^= int.from_bytes(m[off + 8 * i:off + 8 * i + 8], "little")
        s = _keccak_f(s)
    return b"".join(v.to_bytes(8, "little") for v in s[:4])


assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"


def lock_point(address, p, a, b):
    x = int.from_bytes(keccak256(lock_preimage(bytes.fromhex(address[2:]))), "big") % p
    inc = 0
    while True:
        rhs = (x * x * x + a * x + b) % p
        y = pow(rhs, (p + 1) // 4, p)
        if y * y % p == rhs:
            return x, y, inc
        x = (x + 1) % p
        inc += 1


def put(d, name, v):
    d[name] = str(v)
    d[name + "_hex"] = hex(v)


def solve(job):
    c, address = job
    import cypari2
    P = cypari2.Pari()
    P.allocatemem(1 << 30, silent=True)
    p, a, b, n = int(c["p"]), int(c["a"]), int(c["b"]), int(c["n"])
    x, y, inc = lock_point(address, p, a, b)
    E = P.ellinit([a, b], p)
    k = int(P.elllog(E, [x, y], [int(c["Gx"]), int(c["Gy"])], n))
    out = {"bits": c["bits"], "address": address, "increments": inc}
    put(out, "Px", x)
    put(out, "Py", y)
    put(out, "k", k)
    print("solved bits %d %s" % (c["bits"], address), file=sys.stderr, flush=True)
    return out


def main():
    with open(os.path.join(HERE, "table.json")) as f:
        table = json.load(f)
    curves = {c["bits"]: c for c in table["curves"]}
    import cypari2
    P = cypari2.Pari()
    scalar = []
    for bits in SCALAR_BITS:
        c = curves[bits]
        p, n = int(c["p"]), int(c["n"])
        msg = "%s|vector-k|%d" % (table["seed"], bits)
        k = 1 + int.from_bytes(hashlib.sha256(msg.encode()).digest(), "big") % (n - 1)
        E = P.ellinit([int(c["a"]), int(c["b"])], p)
        Q = P.ellmul(E, [int(c["Gx"]), int(c["Gy"])], k)
        v = {"bits": bits}
        put(v, "k", k)
        put(v, "Px", int(Q[0]))
        put(v, "Py", int(Q[1]))
        scalar.append(v)
    jobs = [(curves[bits], addr) for bits in reversed(LOCK_BITS) for addr in ADDRESSES]
    with Pool(max(1, (os.cpu_count() or 2) - 2)) as pool:
        locks = pool.map(solve, jobs, chunksize=1)
    locks.sort(key=lambda v: (v["bits"], ADDRESSES.index(v["address"])))
    with open(os.path.join(HERE, "vectors.json"), "w") as f:
        json.dump({"seed": table["seed"],
                   "lock_derivation": "x = keccak256(abi.encodePacked(address)) mod p; x += 1 "
                                      "(mod p) until x^3+ax+b is a square; y = rhs^((p+1)/4) mod p",
                   "scalar_mult": scalar, "locks": locks}, f, indent=1)
        f.write("\n")


if __name__ == "__main__":
    main()
