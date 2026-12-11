#!/usr/bin/env python3
"""Writes data/primes.bin (SPEC 4.3): the 217 primes of curves/table.json, 32 bytes big-endian each,
in order of the level, and checks the SHA-256 given in the SPEC. Run from contracts/core:

    python3 tools/gen_primes.py
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CORE = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(CORE))
SHA256 = "bd363412b82711929f25d48947525ea5ed802c179c09defebedf507efe384954"

table = json.load(open(os.path.join(REPO, "curves", "table.json")))
primes = {c["bits"]: int(c["p"]) for c in table["curves"]}
assert sorted(primes) == list(range(40, 257))
out = b""
for bits in range(40, 257):
    p = primes[bits]
    assert p.bit_length() == bits and p % 4 == 3
    out += p.to_bytes(32, "big")
assert len(out) == 6944
assert hashlib.sha256(out).hexdigest() == SHA256, "primes.bin does not match SPEC 4.3"
os.makedirs(os.path.join(CORE, "data"), exist_ok=True)
with open(os.path.join(CORE, "data", "primes.bin"), "wb") as f:
    f.write(out)
with open(os.path.join(CORE, "data", "primes.hex"), "w") as f:
    f.write("0x" + out.hex() + "\n")
print("wrote data/primes.bin and data/primes.hex", len(out), "bytes")
