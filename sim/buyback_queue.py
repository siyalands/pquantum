"""
SPEC v1.1 owner decision (b): the buyback queue across blocks, and the per-block cap against pool depth.

  1. Front-running a public queue Q across blocks: best stake and profit for a trader who buys before
     the buyback spends Q and sells after it (constant product, FEE 5 % each way on the ETH side,
     75 % of the trader's own fees join the queue and are spent before the exit).
  2. The opening: a buy of V ETH in the opening block (50 % fee) and the queue it leaves behind.
  3. Throughput: queue inflow from mints per epoch against a fixed CAP_PER_BLOCK and against a cap
     that is a fraction of the pool's ETH.

    python3 buyback_queue.py       # writes results/v9_buyback_queue.md
"""
import math
import os
from rent_reference import created_before, epoch_size, PRICE_STEP, HOOK_STEP

HERE = os.path.dirname(os.path.abspath(__file__))
FEE = 0.05
QSHARE = 0.75
SHIFT = 0.01
R0, T0 = 1.5366, 307_321.0           # opening pool without burns
BLOCKS_PER_DAY = 7200
MINT_SECONDS = 60


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(str(x) for x in r) + " |" for r in rows]
    return "\n".join(out)


def front_run(x, y, Q, B, fee_in=FEE, fee_out=FEE):
    """Buy with B ETH, let the buyback spend Q (+ the queue share of the entry fee), sell everything."""
    x1 = x + B * (1 - fee_in)
    t = y - x * y / x1
    y1 = y - t
    q = Q + QSHARE * fee_in * B
    x2 = x1 + q
    y2 = x1 * y1 / x2                 # bought TOKEN is burned
    out = x2 - x2 * y2 / (y2 + t)
    return out * (1 - fee_out) - B


def best(x, y, Q):
    bestB, bestP = 0.0, 0.0
    for i in range(1, 4001):
        B = x * i / 2000
        p = front_run(x, y, Q, B)
        if p > bestP:
            bestB, bestP = B, p
    return bestB, bestP


def main():
    md = ["# V9 - buyback queue across blocks; per-block cap against pool depth\n"]

    # 1
    rows = []
    for q in (0.02, 0.05, 0.0527, 0.06, 0.08, 0.10, 0.15, 0.20, 0.30, 0.50, 1.00):
        Q = q * R0
        B, P = best(R0, T0, Q)
        blocks = math.ceil(2 * math.log(1 + q) / math.log(1 + SHIFT))
        small = (1 - FEE) ** 2 * (1 + q) ** 2 - 1
        rows.append([f"{100*q:.1f} %", f"{Q:.3f}", f"{100*((1+q)**2-1):.1f} %", blocks, f"{100*small:+.1f} %",
                     f"{B:.3f}", f"{P:.4f}", f"{100*P/Q:.1f} %"])
    md += ["## 1. Buying ahead of a known queue and selling after it (pool 1.5366 ETH / 307,321 TOKEN)\n",
           table(["queue / pool ETH", "queue ETH", "price move of the whole buyback", "blocks at 1 % per block",
                  "return on a very small stake", "best stake ETH", "best profit ETH", "profit / queue"], rows),
           "\nBreak-even: (1 + Q/x)^2 * 0.95^2 = 1, i.e. Q/x = 1/0.95 - 1 = 5.26 %. The ratios do not depend on the",
           "pool size. The profit is paid out of the ETH the buyback put into the pool; it is never more than a",
           "fraction of the queue.\n"]

    # 2
    rows = []
    for V in (0.1, 0.5, 1.0, 3.0, 10.0):
        x = R0 + 0.5 * V
        t = T0 - R0 * T0 / x
        y = T0 - t
        Q = QSHARE * 0.5 * V
        # the sniper's own exit after the whole queue was spent, 5 % fee
        x2 = x + Q
        y2 = x * y / x2
        out = (x2 - x2 * y2 / (y2 + t)) * (1 - FEE)
        B, P = best(x, y, Q)
        rows.append([V, f"{x:.3f}", f"{Q:.3f}", f"{100*Q/x:.0f} %", f"{100*(out-V)/V:+.0f} %", f"{P:.3f}", f"{100*P/Q:.0f} %"])
    md += ["## 2. The opening block: a buy of V ETH at the 50 % fee\n",
           table(["V ETH", "pool ETH after", "queue left ETH", "queue / pool", "the buyer's result if he exits after the buyback",
                  "best profit of a second trader entering at 5 % ETH", "as share of the queue"], rows), ""]

    # 3
    rows = []
    pool = R0
    for e in range(7, 15):
        n = created_before(e)
        hook_per_mint = HOOK_STEP * n / 1e18
        q_per_mint = QSHARE * hook_per_mint
        per_day = q_per_mint * 86400 / MINT_SECONDS
        fixed004 = 0.04 * BLOCKS_PER_DAY
        fixed_open = R0 / 125 * BLOCKS_PER_DAY
        rel = pool / 125 * BLOCKS_PER_DAY
        shift = pool * (math.sqrt(1 + SHIFT) - 1) * BLOCKS_PER_DAY
        rows.append([e, f"{n+1:,}", f"{pool:.1f}", f"{q_per_mint:.4f}", f"{100*q_per_mint/pool:.2f} %", f"{per_day:.1f}",
                     f"{fixed004:.0f}" + (" (overrun)" if per_day > fixed004 else ""),
                     f"{fixed_open:.0f}" + (" (overrun)" if per_day > fixed_open else ""),
                     f"{100*0.04/pool:.3f} %", f"{min(rel, shift):.0f}"])
        pool += q_per_mint * epoch_size(e)          # the buyback's ETH stays in the pool
    md += ["## 3. Queue inflow from mints against the buyback's capacity (60 s per mint, no trading, no burns)\n",
           table(["epoch", "first id", "pool ETH at epoch start (opening + all buybacks)", "queue ETH per mint",
                  "per mint / pool", "queue inflow ETH per day", "capacity, fixed 0.04 ETH per block",
                  "capacity, fixed opening/125 = 0.0123", "0.04 ETH as share of the pool",
                  "capacity, pool/125 per block and 1 % shift"], rows),
           "\nThe 1 % shift limit needs sqrt(1.01) - 1 = 0.499 % of the pool's ETH per block from a standing start.",
           "A fixed cap falls behind the mint income alone (epoch 13 for 0.04 ETH, epoch 11 for 0.0123 ETH) and the queue",
           "then grows without bound; a cap that is a share of the pool never does.\n"]

    path = os.path.join(HERE, "results", "v9_buyback_queue.md")
    open(path, "w").write("\n".join(md) + "\n")
    print("\n".join(md))


if __name__ == "__main__":
    main()
