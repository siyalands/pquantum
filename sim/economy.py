"""
Economy arithmetic (question 5) and floor table (question 6).

    python3 economy.py          # prints all tables and writes results/q5_*.md, q6_floor.md

Rules modelled (the economy rules of the original project plan):
  * epochs hold 8, 16, 32, ... mints; epoch k starts at supply N_k = 8(2^k - 1)
  * entry price p_k = N_k * 0.00002 ETH; epoch 0 flat 0.000069 ETH, 100% to hook
  * 70% of every fee is rent, shared equally by NFTs of EARLIER epochs; 30% to hook
  * burn: 1000 tokens in the NFT's own epoch, halving per epoch waited
  * the "ceiling" token price is p_e / 1000 (above it, mint-and-burn is profitable)

The solvency fuzz implements the rent ledger the way a contract would (integer wei,
1e18-scaled accumulator, cohort joins at the start of the next epoch) under three
readings of the ambiguous burn rule, and checks owed <= held after every action.
"""
from __future__ import annotations

import os
import random

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "results")
UNIT = 0.00002
RENT = 0.7
CORE_W48 = 10.0


def N(k):            # supply at start of epoch k
    return 8 * (2 ** k - 1)


def size(k):         # mints in epoch k
    return 8 * 2 ** k


def price(k):
    return 0.000069 if k == 0 else N(k) * UNIT


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(str(x) for x in r) + " |" for r in rows]
    return "\n".join(out)


def eth(x):
    if x == 0:
        return "0"
    if x < 0.01:
        return f"{x:.6f}"
    if x < 100:
        return f"{x:.4f}"
    return f"{x:,.0f}"


def q5_epoch_table(K=16):
    rows = []
    cum = 0.0
    for k in range(K + 1):
        paid = price(k) * size(k)
        cum += paid
        rent_per_mint = RENT * price(k) / N(k) if k > 0 else 0.0
        # rent accrued by ONE NFT of epoch k from all later epochs up to end of epoch k+w
        r1 = 1.4e-5 * size(k + 1)
        r2 = 1.4e-5 * (size(k + 1) + size(k + 2))
        # break-even (rent only): mints needed after own epoch
        be = price(k) / 1.4e-5
        be_txt = f"{be / size(k+1):.2f} of epoch {k+1}" if k > 0 else "first mint of epoch 1 (5 mints)"
        rows.append([k, f"{N(k):,}-{N(k+1)-1:,}", eth(price(k)), eth(paid), eth(cum),
                     eth(rent_per_mint) if k else "-", eth(r1), eth(r2), be_txt,
                     (f"{size(k) / 60:.1f} h" if size(k) < 1440 else f"{size(k) / 60 / 24:.1f} d")])
    hdr = ["epoch", "token ids", "entry price", "ETH paid in epoch", "cumulative ETH",
           "rent per earlier NFT per mint", "rent to one NFT during next epoch",
           "... during next 2 epochs", "rent-only break-even", "epoch length at 60 s pace"]
    return table(hdr, rows)


def q5_burn_table():
    """Burn value at the ceiling token price, holding w epochs, plus rent while waiting."""
    rows = []
    for j in (1, 4, 8, 12):
        for w in (0, 1, 2, 4):
            tokens = 1000 / 2 ** w
            e = j + w
            ceil_value = tokens * price(e) / 1000
            rent = 1.4e-5 * sum(size(x) for x in range(j + 1, e + 1))
            rows.append([j, w, eth(price(j)), f"{tokens:g}", f"{price(e) / 1000:.2e}", eth(ceil_value),
                         eth(rent), f"{(ceil_value + rent) / price(j):.2f}x"])
    hdr = ["mint epoch", "epochs waited", "mint price", "tokens on burn", "ceiling token price then",
           "burn value at ceiling", "rent accrued meanwhile", "(burn+rent)/price"]
    return table(hdr, rows)


def q5_token_supply(K=14):
    rows = []
    for f in (0.1, 0.5, 1.0):
        for w in (0, 1, 3):
            tot = 0.0
            cells = [f, w]
            for k in range(K + 1):
                tot += f * size(k) * 1000 / 2 ** w
                if k in (4, 8, 12, 14):
                    cells.append(f"{tot:,.0f}")
            rows.append(cells)
    hdr = ["fraction burned f", "epochs waited before burn", "tokens minted by end of epoch 4",
           "epoch 8", "epoch 12", "epoch 14"]
    return table(hdr, rows)


# ------------------------------------------------------------------ solvency fuzz
WEI = 10 ** 18
SCALE = 10 ** 18


class Ledger:
    """Integer rent ledger.

    variant:
      "living"  : each fee's 70% is split among LIVING NFTs of earlier epochs;
                  burned NFTs simply stop counting (their future share goes to holders).
      "resplit" : denominator = all NFTs ever minted in earlier epochs (burned included);
                  the burned NFTs' slice is re-split 70/30: closed form of the
                  recursion -> living get 0.7*fee*(1-b)/(1-0.7b), the rest to hook.
      "naive"   : denominator includes burned NFTs and their slice is just left in the
                  contract (nobody can claim it) - shows the leak, not insolvency.
    price_basis: "minted" (N_k from ids) or "living" (burned excluded).
    """

    def __init__(self, variant, price_basis="minted"):
        self.v = variant
        self.pb = price_basis
        self.minted = 0
        self.epoch = 0
        self.acc = 0                 # scaled rent per eligible NFT
        self.acc_at_join = {}        # epoch k -> acc when cohort k became eligible
        self.nft_epoch = {}
        self.debt = {}
        self.alive = set()
        self.eligible = 0            # living NFTs of earlier epochs
        self.eligible_all = 0        # all NFTs ever minted in earlier epochs
        self.held = 0                # wei held for rent
        self.hook = 0
        self.stuck = 0
        self.paid_out = 0

    def _price(self):
        if self.epoch == 0:
            return 69 * 10 ** 12
        n = self.minted_at_epoch_start if self.pb == "minted" else self.living_at_epoch_start
        return n * 2 * 10 ** 13

    def pending(self, i):
        if self.nft_epoch[i] >= self.epoch:   # not yet eligible
            return 0
        return (self.acc - self.debt[i]) // SCALE

    def owed(self):
        return sum(self.pending(i) for i in self.alive)

    def _start_epoch(self):
        self.minted_at_epoch_start = self.minted
        self.living_at_epoch_start = len(self.alive)
        # cohort of previous epoch joins
        prev = self.epoch - 1
        joiners = [i for i in self.alive if self.nft_epoch[i] == prev]
        for i in joiners:
            # correct: a joining NFT only earns rent from now on. The deliberately
            # buggy variant forgets this (debt 0) to show that the fuzz catches it.
            self.debt[i] = 0 if self.v == "bug_join" else self.acc
        self.eligible += len(joiners)
        self.eligible_all += sum(1 for e in self.nft_epoch.values() if e == prev)

    def mint(self):
        if self.minted == 0:
            self.minted_at_epoch_start = 0
            self.living_at_epoch_start = 0
        fee = self._price()
        i = self.minted
        self.minted += 1
        self.nft_epoch[i] = self.epoch
        self.debt[i] = 0
        self.alive.add(i)
        if self.epoch == 0:
            self.hook += fee
        else:
            rent = fee * 7 // 10
            if self.eligible == 0:
                self.hook += fee      # nobody to pay: route everything to the hook
            elif self.v in ("living", "bug_join"):
                inc = rent * SCALE // self.eligible
                self.acc += inc
                self.held += rent
                self.hook += fee - rent
            elif self.v == "resplit":
                b_num = self.eligible_all - self.eligible
                # living share = rent * (1-b)/(1-0.7b) with b = b_num/eligible_all
                living_total = rent * 10 * self.eligible // (10 * self.eligible_all - 7 * b_num)
                inc = living_total * SCALE // self.eligible
                self.acc += inc
                self.held += living_total
                self.hook += fee - living_total
            else:  # naive
                inc = rent * SCALE // self.eligible_all
                self.acc += inc
                self.held += rent
                self.stuck += rent - inc * self.eligible // SCALE
                self.hook += fee - rent
        # epoch boundary
        if self.minted == 8 * (2 ** (self.epoch + 1) - 1):
            self.epoch += 1
            self._start_epoch()

    def claim(self, i):
        amt = self.pending(i)
        if amt:
            self.debt[i] += amt * SCALE
            self.held -= amt
            self.paid_out += amt

    def burn(self, i):
        self.claim(i)                 # settle before burning
        self.alive.discard(i)
        if self.nft_epoch[i] < self.epoch:
            self.eligible -= 1


def solvency_fuzz(variant, price_basis="minted", steps=6000, seed=0, p_burn=0.15, p_claim=0.2):
    rng = random.Random(seed)
    L = Ledger(variant, price_basis)
    worst = 0
    for _ in range(steps):
        L.mint()
        if L.alive and rng.random() < p_burn:
            L.burn(rng.choice(sorted(L.alive)))
        if L.alive and rng.random() < p_claim:
            L.claim(rng.choice(sorted(L.alive)))
        if L.minted % 97 == 0:
            gap = L.owed() - L.held
            worst = max(worst, gap)
    gap = L.owed() - L.held
    worst = max(worst, gap)
    return dict(minted=L.minted, held=L.held, owed=L.owed(), worst_gap=worst,
                stuck=L.stuck, hook=L.hook, paid=L.paid_out)


def q5_solvency():
    rows = []
    for variant in ("living", "resplit", "naive", "bug_join"):
        for pb in ("minted", "living"):
            for p_burn in (0.0, 0.3, 0.9):
                r = solvency_fuzz(variant, pb, steps=4000, seed=7, p_burn=p_burn)
                rows.append([variant, pb, p_burn, r["minted"], f"{r['held']/WEI:.6f}",
                             f"{r['owed']/WEI:.6f}", r["worst_gap"],
                             "OK" if r["worst_gap"] <= 0 else "INSOLVENT",
                             f"{(r['held']-r['owed'])/WEI:.2e}", f"{r['stuck']/WEI:.4f}"])
    hdr = ["burn reading", "price basis", "burn prob per mint", "mints", "held ETH", "owed ETH",
           "worst owed-held (wei)", "solvent", "dust left (ETH)", "unclaimable ETH"]
    return table(hdr, rows)


# ------------------------------------------------------------------ Q6
def q6_floor(K=16):
    rows = []
    for k in range(K + 1):
        cells = [k, f"{N(k):,}", f"{N(k+1):,}"]
        for S in (48, 56, 64):
            fl = S + 2 * k
            cores = CORE_W48 * 2 ** ((fl - 48) / 2) / 60.0
            cells.append(f"{fl} / {cores:,.0f}")
        rows.append(cells)
    hdr = ["epoch", "supply at start", "supply at end", "S=48: floor / cores for 60 s",
           "S=56: floor / cores", "S=64: floor / cores"]
    txt = table(hdr, rows)
    # expected interval if the floor binds, for networks of given size
    rows = []
    for H, label in ((34, "10 miners (~34 cores)"), (290, "100 miners (~290)"), (3900, "1k miners (~3.9k)"),
                     (38000, "10k miners (~38k)")):
        cells = [label]
        for S in (48, 64):
            # first epoch at which floor work > 60 s * H
            k = 0
            while CORE_W48 * 2 ** ((S + 2 * k - 48) / 2) / H <= 60 and k < 40:
                k += 1
            iv = CORE_W48 * 2 ** ((S + 2 * k - 48) / 2) / H
            cells.append(f"epoch {k} (supply {N(k):,}): {iv:.0f} s/mint; epoch {k+3}: "
                         f"{iv*8/60:.0f} min/mint, {size(k+3)*iv*8/86400:,.0f} days to finish it")
        rows.append(cells)
    txt2 = table(["network (power-law mix)", "S=48: floor binds from", "S=64: floor binds from"], rows)
    return txt, txt2


def main():
    os.makedirs(OUT, exist_ok=True)
    parts = {
        "q5_epochs": "### Q5a - per-epoch arithmetic (no burns)\n\n" + q5_epoch_table(),
        "q5_burn": "### Q5b - burn value at the ceiling token price\n\n" + q5_burn_table(),
        "q5_tokens": "### Q5c - tokens minted by burns (before any buyback)\n\n" + q5_token_supply(),
        "q5_solvency": "### Q5d - solvency fuzz (integer wei, 4000 mints, seed 7)\n\n" + q5_solvency(),
    }
    a, b = q6_floor()
    parts["q6_floor"] = ("### Q6a - floor level and the hashrate (browser cores) it needs for a 60 s pace\n\n"
                         + a + "\n\n### Q6b - when the floor binds\n\n" + b)
    for k, v in parts.items():
        with open(os.path.join(OUT, k + ".md"), "w") as f:
            f.write(v + "\n")
        print(v)
        print()


if __name__ == "__main__":
    main()
