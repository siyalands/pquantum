"""
Question 4: batch-ECDLP / precomputation advantage on a FIXED curve (closed form).

    python3 batch_ecdlp.py      # prints tables, writes results/q4_closed_form.md

Model (Bernstein-Lange, "Computing small discrete logarithms faster", 2012; the
constants below are the commonly quoted ones and are uncertain by a factor ~2,
which moves no conclusion because everything scales with sqrt(T)):
  honest solve, no table         : C_H = 0.886 sqrt(n)        (sqrt(pi n / 4))
  build table of T dist. points  : C_P = 1.21 sqrt(n T)
  each further solve with table  : C_Q = 1.93 sqrt(n / T)
The negation map speeds up both sides by ~sqrt(2) and cancels.
n ~ 2^b for a b-bit curve. Work unit for absolute times: one browser core does
2^24 group ops in 10 s (A3 target); a strong GPU is assumed at 2^32 ops/s
(~2,600 browser cores). Both are assumptions - only ratios matter for the verdict.
"""
from __future__ import annotations

import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "results")
CH, CP, CQ = 0.886, 1.21, 1.93
GPU_OPS = 2.0 ** 32
CORE_OPS = 2.0 ** 24 / 10
BYTES_PER_ENTRY = 16
USD_PER_GPU_HOUR = 2.0


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(str(x) for x in r) + " |" for r in rows]
    return "\n".join(out)


def mem(T):
    b = T * BYTES_PER_ENTRY
    for unit, s in (("TB", 1e12), ("GB", 1e9), ("MB", 1e6), ("KB", 1e3)):
        if b >= s:
            return f"{b / s:.0f} {unit}"
    return f"{b:.0f} B"


def per_table():
    rows = []
    for lt in (10, 16, 20, 25, 30, 36, 40):
        T = 2.0 ** lt
        adv = CH * math.sqrt(T) / CQ                 # speed-up per solve once table exists
        pre = CP * math.sqrt(T) / CH                 # precomputation in honest-solve units
        be = pre / (1 - 1 / adv) if adv > 1 else float("inf")
        rows.append([f"2^{lt}", mem(T), f"{adv:,.0f}x", f"{pre:,.0f}", f"{be:,.0f}" if be != float("inf") else "never"])
    return table(["table size T", "memory (16 B/entry)", "speed-up per solve", "build cost (honest solves)",
                  "break-even: own mints at this curve"], rows)


def optimal_M():
    rows = []
    for M in (8, 64, 512, 1440, 4096, 10080, 32768, 262144):
        T = M * CQ / CP
        att = 2 * math.sqrt(CP * CQ * M)             # in units of sqrt(n)
        hon = CH * M
        rows.append([f"{M:,}", f"{T:,.0f}", mem(T), f"{hon / att:.1f}x"])
    return table(["mints the attacker takes on ONE curve (M)", "optimal T", "memory",
                  "total advantage (honest work / attacker work)"], rows)


def absolute():
    rows = []
    for b in (60, 70, 80, 90):
        n = 2.0 ** b
        honest = CH * math.sqrt(n)
        for M in (1440, 10080):
            T = M * CQ / CP
            pre = CP * math.sqrt(n * T)
            per = CQ * math.sqrt(n / T)
            rows.append([b, f"{honest / CORE_OPS / 3600:,.1f} core-h / {honest / GPU_OPS:,.3g} GPU-s",
                         f"{M:,}", f"{pre / GPU_OPS / 3600:,.3g} GPU-h (${pre / GPU_OPS / 3600 * USD_PER_GPU_HOUR:,.2f})",
                         f"{per / GPU_OPS:,.3g} GPU-s",
                         f"{(pre + M * per) / GPU_OPS / 3600:,.3g} GPU-h vs {M * honest / GPU_OPS / 3600:,.3g} GPU-h honest"])
    return table(["level b", "one honest solve", "mints wanted M (1 day / 1 week at 60 s)",
                  "build table (optimal T)", "each solve afterwards", "total attacker vs honest"], rows)


def share():
    rows = []
    for phi in (0.01, 0.05, 0.2):
        for M in (1440, 10080):
            A = CH * M / (2 * math.sqrt(CP * CQ * M))
            eff = phi * A
            rows.append([f"{100 * phi:.0f}%", f"{M:,}", f"{A:.0f}x", f"{100 * eff / (1 - phi + eff):.0f}%"])
    return table(["attacker raw hash (share of network)", "mints at one curve", "advantage A",
                  "steady-state share of mints ~ phi*A/(1-phi+phi*A)"], rows)


def mitigations():
    rows = [
        ["several curves per level, chosen by address", "none: addresses are free, attacker grinds an address "
         "that maps to the curve he has a table for", "small"],
        ["K fixed curves per level, rotating seed", "advantage / sqrt(K) at best (attacker builds K tables); "
         "storage K x levels on chain", "large on-chain table"],
        ["lock depends on a recent checkpoint", "none against tables (same group: a table solves ANY point "
         "on that curve); it does make hoards expire", "small; adds stale work"],
        ["raise the level", "none: build cost in honest-solve units is level-independent (1.37 sqrt(T))", "-"],
        ["fresh curve per checkpoint (every R mints)", "caps advantage at ~0.29 sqrt(R); R<=12 gives none; but "
         "miners mid-solve lose work at every switch", "needs on-chain order check (below)"],
        ["**curve per lock**: a,b = H(address, nonce, level, i); miner finds i with prime order and supplies n; "
         "contract checks n prime, n in Hasse interval, n*G = O, n != p, p^k != 1 mod n for k<=20, a,b != 0",
         "removes batch advantage completely; solutions still never expire",
         "miner: ~1.6*b point-counts of 4*p^(1/4) ops each (8% at 48 bits, 0.7% at 64, <0.1% at 80); "
         "contract: one extra scalar multiplication + a few modexps"],
    ]
    return table(["mitigation", "effect on precomputation", "cost"], rows)


def overhead():
    rows = []
    for b in (40, 48, 56, 64, 80, 96):
        trials = math.log(2.0 ** b) / 0.44           # P(prime order) ~ 0.44 / ln p
        cnt = trials * 4 * 2.0 ** (b / 4)
        rho = CH * 2.0 ** (b / 2)
        rows.append([b, f"{trials:.0f}", f"{100 * cnt / rho:.2f}%"])
    return table(["level", "expected curves tried", "point counting / rho work"], rows)


def main():
    os.makedirs(OUT, exist_ok=True)
    txt = ("### Q4a - one table on a fixed curve\n\n" + per_table()
           + "\n\n### Q4b - optimal table for M mints on one curve (memory is NOT the limit)\n\n" + optimal_M()
           + "\n\n### Q4c - absolute numbers (GPU = 2^32 ops/s, $" + f"{USD_PER_GPU_HOUR:.0f}" + "/GPU-h)\n\n" + absolute()
           + "\n\n### Q4d - share of mints a precomputing miner takes at steady state\n\n" + share()
           + "\n\n### Q4e - mitigations\n\n" + mitigations()
           + "\n\n### Q4f - overhead of per-lock curves (BSGS point counting, P(prime order) ~ 0.44/ln p)\n\n"
           + overhead())
    with open(os.path.join(OUT, "q4_closed_form.md"), "w") as f:
        f.write(txt + "\n")
    print(txt)


if __name__ == "__main__":
    main()
