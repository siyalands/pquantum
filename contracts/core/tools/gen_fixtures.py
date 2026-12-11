#!/usr/bin/env python3
"""Test tooling: solves small locks with the Python reference (sim/lock_reference.py) so that the
Foundry tests can run real end-to-end mints. Writes test/fixtures/locks.json.

    python3 tools/gen_fixtures.py [count]        # from contracts/core; takes a few minutes

Lock j (0-based) is meant for token id j + 1. Its level is the lowest one the contract accepts for
that id when START_BITS = LAUNCH_BITS = 40 and the idle relief is complete (floor - 2 bits):
ids 1-24 -> 40, 25-56 -> 42, 57-120 -> 44, 121-248 -> 46. The miner is ACTORS[j % 4], the serial j // 4.
All locks are for chain id 1 and the collection address of the SPEC vectors.
"""
import json
import os
import sys
from multiprocessing import Pool

HERE = os.path.dirname(os.path.abspath(__file__))
CORE = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(CORE))
sys.path.insert(0, os.path.join(REPO, "sim"))
import lock_reference as ref  # noqa: E402

CHAIN_ID = 1
COLLECTION = "0x00000000000000000000000000000000000c0117"
ACTORS = ["0x00000000000000000000000000000000000A0001", "0x00000000000000000000000000000000000a0002",
          "0x00000000000000000000000000000000000A0003", "0x00000000000000000000000000000000000a0004"]


def epoch_of(token_id):
    return (token_id + 7).bit_length() - 4


def level_for(token_id):
    return 40 + 2 * max(epoch_of(token_id) - 1, 0)


def make(j):
    level = level_for(j + 1)
    miner = ACTORS[j % 4]
    serial = j // 4
    p = ref.prime_of(level)
    counter, n = ref.find_counter(CHAIN_ID, COLLECTION, miner, level, serial, use_pari=False)
    root = ref.lock_root(CHAIN_ID, COLLECTION, miner, level, serial, counter)
    b = ref.curve_b(root, p)
    gx, gy, _ = ref.hash_to_curve(ref.TAG_G, root, b, p)
    px, py, _ = ref.hash_to_curve(ref.TAG_P, root, b, p)
    k = ref.solve_dlog((gx, gy), (px, py), n, p, seed=j + 1)
    err, detail, data = ref.verify(CHAIN_ID, COLLECTION, miner, level, serial, counter, n, k)
    assert err is None, (j, err, detail)
    return dict(level=level, miner=miner, serial=serial, counter=counter, n=hex(n), k=hex(k),
                commit="0x" + data["commit"].hex())


def main():
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 136
    with Pool(min(10, os.cpu_count() or 1)) as pool:
        locks = pool.map(make, range(count), chunksize=1)
    out = dict(format="lock-fixtures", chainId=CHAIN_ID, collection=COLLECTION, actors=ACTORS, count=count,
               level=[v["level"] for v in locks], miner=[v["miner"] for v in locks],
               serial=[v["serial"] for v in locks], counter=[v["counter"] for v in locks],
               n=[v["n"] for v in locks], k=[v["k"] for v in locks], commit=[v["commit"] for v in locks])
    os.makedirs(os.path.join(CORE, "test", "fixtures"), exist_ok=True)
    with open(os.path.join(CORE, "test", "fixtures", "locks.json"), "w") as f:
        json.dump(out, f, indent=1)
        f.write("\n")
    print("wrote test/fixtures/locks.json", count)


if __name__ == "__main__":
    main()
