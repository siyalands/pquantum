"""
SPEC v1.1 owner decision (a): TOKEN that exists when the pool opens.

Runs the integer economy model (rent_reference.py) to the trading gate (1016 mints) under different
burner behaviours and reports the TOKEN outstanding (S), the launch reserve (R = 75 % of what the hook
received), the pool's TOKEN side (T = R / LAUNCH_PRICE) and what a sale of all of S into the fresh pool
does (constant product, fee on the ETH side).

    python3 pregate_burn.py        # writes results/v8_pregate_burn.md
"""
import os
from rent_reference import Collection, epoch_of, epoch_size, created_before, price_of, burn_reward_at, RENT_STEP

GATE = 1016
LAUNCH_PRICE = 5 * 10 ** 12           # wei per whole TOKEN
PROJECT_BPS = 2500
E18 = 10 ** 18
HERE = os.path.dirname(os.path.abspath(__file__))


def run(burn_in_own_epoch, burn_at_gate):
    """burn_in_own_epoch(id) -> burn at the first chance (reward 1000); burn_at_gate(id) -> burn at 1016."""
    c = Collection()
    reserve = 0
    for _ in range(GATE):
        tid, _, hook = c.mint()
        reserve += hook - hook * PROJECT_BPS // 10000
        prev = tid - 1                                   # burnable now: a later token exists
        if prev >= 1 and prev in c.alive and burn_in_own_epoch(prev):
            c.burn(prev)
    for tid in sorted(c.alive):
        if tid < GATE and burn_at_gate(tid):
            c.burn(tid)
    return c, reserve


def dump(R, T, S, fee_bps):
    out = R * S // (T + S)
    return out, out * (10000 - fee_bps) // 10000


def row(name, c, R):
    S = c.tokens
    T = R * E18 // LAUNCH_PRICE
    if S == 0:
        return [name, "0", f"{R/E18:.4f}", f"{T/E18:,.0f}", "-", "-", "-", "-", "-"]
    gross, net5 = dump(R, T, S, 500)
    _, net50 = dump(R, T, S, 5000)
    price_after = (T / (T + S)) ** 2
    return [name, f"{S/E18:,.0f}", f"{R/E18:.4f}", f"{T/E18:,.0f}", f"{S/T:.2f}",
            f"{gross/E18:.3f} ({100*gross/R:.0f} %)", f"{100*price_after:.1f} %",
            f"{net50/E18:.3f} / {net5/E18:.3f}", f"{net5/E18/(S/E18)*1000:.5f}"]


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(str(x) for x in r) + " |" for r in rows]
    return "\n".join(out)


def main():
    md = ["# V8 - TOKEN outstanding at the pool opening (pre-gate burns)\n",
          "Model: sim/rent_reference.py to 1016 mints; LAUNCH_PRICE 0.000005 ETH; reserve = 75 % of hook income;",
          "dump = all outstanding TOKEN sold into the fresh pool (x*y=k), fee on the ETH side.\n"]

    # 1. per-epoch economics of one token
    rows = []
    for e in range(7):
        first = created_before(e) + 1
        price = price_of(first)
        rent_to_gate = RENT_STEP * max(0, GATE - created_before(e + 1))
        at_gate = burn_reward_at(first, GATE)
        extra = 1000 * E18 - at_gate
        be = rent_to_gate / (extra / E18) if extra else float("nan")
        rent_next = RENT_STEP * 1024 if e == 6 else RENT_STEP * 1024
        rows.append([e, epoch_size(e), f"{price/E18:.5f}", f"{price/1000/LAUNCH_PRICE*100:.1f} %",
                     f"{rent_to_gate/E18:.5f}", f"{at_gate/E18:.1f}",
                     "-" if not extra else f"{be/LAUNCH_PRICE:.2f}x",
                     f"{rent_next/E18:.5f}"])
    md += ["## 1. One token: burn in its own epoch (1000 TOKEN) or hold to the gate\n",
           table(["epoch", "tokens", "mint price ETH", "cost of 1000 TOKEN by mint-and-burn, % of LAUNCH_PRICE",
                  "rent earned by mint 1016 if held (no burns) ETH", "burn reward at the gate TOKEN",
                  "TOKEN price at which burning early beats holding", "rent in epoch 7 alone ETH"], rows),
           "\nBurning early gives up the rent column and keeps (1000 - reward at the gate) more TOKEN. 1000 TOKEN are",
           "0.005 ETH at LAUNCH_PRICE; one epoch of rent is 0.0143 ETH.\n"]

    # 2. scenarios
    every = lambda k: (lambda tid: tid % k == 0)
    scen = [
        ("nobody burns", lambda t: False, lambda t: False),
        ("5 % burn in own epoch", every(20), lambda t: False),
        ("10 % burn in own epoch", every(10), lambda t: False),
        ("25 % burn in own epoch", every(4), lambda t: False),
        ("50 % burn in own epoch", every(2), lambda t: False),
        ("90 % burn in own epoch", lambda tid: tid % 10 != 0, lambda t: False),
        ("epochs 0-4 all burn in own epoch (cheap mints)", lambda t: epoch_of(t) <= 4, lambda t: False),
        ("epochs 0-5 all burn in own epoch", lambda t: epoch_of(t) <= 5, lambda t: False),
        ("10 % of holders burn at the gate", lambda t: False, every(10)),
        ("epoch 6 holders burn at the gate", lambda t: False, lambda t: epoch_of(t) == 6),
        ("everyone holds, then all burn at the gate (= maximum if burning is closed before the gate)",
         lambda t: False, lambda t: True),
        ("everyone burns in own epoch (maximum today)", lambda t: True, lambda t: True),
    ]
    rows = []
    for name, own, gate in scen:
        c, R = run(own, gate)
        rows.append(row(name, c, R))
    md += ["## 2. Scenarios at the opening\n",
           table(["behaviour", "S = TOKEN outstanding", "reserve R ETH", "T in pool", "S / T",
                  "gross ETH a full dump removes", "price after, % of LAUNCH_PRICE",
                  "sellers receive at 50 % / 5 % fee ETH", "ETH per 1000 TOKEN (5 % fee, average)"], rows), ""]

    # 3. frozen clock: every pre-gate token counts as own-epoch at the gate
    c, R = run(lambda t: False, lambda t: False)
    T = R * E18 // LAUNCH_PRICE
    S = 1015 * 1000 * E18
    gross, net5 = dump(R, T, S, 500)
    md += ["## 3. Burning closed until the pool is open\n",
           f"- clock not frozen: the most that can be burned in the opening block is the 'all burn at the gate' row.",
           f"- clock frozen until the gate (every pre-gate token still worth 1000): S = 1,015,000, a full dump removes "
           f"{gross/E18:.3f} ETH ({100*gross/R:.0f} %), price after {100*(T/(T+S))**2:.1f} % of LAUNCH_PRICE.\n"]

    # 4. reference depth for comparison
    rows = []
    for S_k in (50_000, 200_000, 500_000, 682_625, 1_015_000):
        r = []
        for R_, T_ in ((R, T), (5 * E18, 10 ** 6 * E18)):
            g, _ = dump(R_, T_, S_k * E18, 0)
            r.append(f"{g/E18:.3f} ({100*g/R_:.0f} %)")
        rows.append([f"{S_k:,}"] + r)
    md += ["## 4. Same dump against the reference pool depth\n",
           table(["S", f"this design ({R/E18:.3f} ETH / {T/E18:,.0f} TOKEN)", "reference (5 ETH / 1,000,000 TOKEN)"], rows), ""]

    path = os.path.join(HERE, "results", "v8_pregate_burn.md")
    open(path, "w").write("\n".join(md) + "\n")
    print("\n".join(md))


if __name__ == "__main__":
    main()
