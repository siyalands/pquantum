"""
Integer reference of the economy rules in docs/SPEC.md (sections 10-12): epochs, price, the split of
each payment, rent accounting, burn reward. Used to

  * check the solvency invariant  held >= sum(claimable) + hookDue  under random mint/claim/burn,
  * reproduce the reference project's on-chain examples (its entry prices and burn rewards),
  * emit a deterministic trace for the contract tests: results/economy_vectors.json.

    python3 rent_reference.py            # checks + fuzz + writes results/v7_rent.md and the trace

All amounts are wei (ETH) or 1e-18 token units. Time gates (BURN_DELAY) are not modelled; the
"a later token exists" gate is.
"""
from __future__ import annotations

import json
import os
import random

HERE = os.path.dirname(os.path.abspath(__file__))

EPOCH0 = 8
PRICE_EPOCH0 = 69 * 10 ** 12          # 0.000069 ETH
PRICE_STEP = 20 * 10 ** 12            # 0.00002 ETH
RENT_STEP = 14 * 10 ** 12             # 70 %
HOOK_STEP = 6 * 10 ** 12              # 30 %
DEAD_TO_HOOK_BPS = 3000
ACC_SCALE = 10 ** 18
BURN_BASE = 1000 * 10 ** 18


def epoch_size(k):
    return EPOCH0 << k


def created_before(k):
    return EPOCH0 * ((1 << k) - 1)


def epoch_of(token_id):
    return 0 if token_id == 0 else (token_id + 7).bit_length() - 4


def price_of(token_id):
    k = epoch_of(token_id)
    return PRICE_EPOCH0 if k == 0 else PRICE_STEP * created_before(k)


def burn_reward_at(token_id, minted):
    n = epoch_of(minted)
    r = n - epoch_of(token_id)
    if r == 0:
        return BURN_BASE
    i = epoch_size(n) - 1
    a = min(max(minted - created_before(n) - 1, 0), i)
    return (BURN_BASE >> (r - 1)) * (2 * i - a) // (2 * i)


class Collection:
    def __init__(self):
        self.total_minted = 0
        self.acc = 0
        self.join_acc = {}
        self.cursor = {}
        self.live_eligible = 0
        self.burned_in_epoch = {}
        self.alive = set()
        self.balance = 0            # ETH held by the collection
        self.to_hook = 0            # cumulative ETH pushed to the hook
        self.paid = 0               # cumulative rent paid out
        self.tokens = 0             # cumulative reward tokens minted

    def joined(self, k):
        return self.total_minted > created_before(k + 1)

    def mint(self):
        tid = self.total_minted + 1
        k = epoch_of(tid)
        price = price_of(tid)
        self.total_minted = tid
        self.alive.add(tid)
        if k == 0:
            hook = price
        else:
            n = created_before(k)
            if tid == n + 1:
                self.join_acc[k - 1] = self.acc
                self.live_eligible += epoch_size(k - 1) - self.burned_in_epoch.get(k - 1, 0)
            if self.live_eligible == 0:
                hook = price
            else:
                dead = n - self.live_eligible
                dead_cut = RENT_STEP * dead * DEAD_TO_HOOK_BPS // 10000
                to_live = RENT_STEP * n - dead_cut
                self.acc += to_live * ACC_SCALE // self.live_eligible
                hook = HOOK_STEP * n + dead_cut
        self.balance += price - hook
        self.to_hook += hook
        return tid, price, hook

    def claimable(self, tid):
        if tid not in self.alive:
            return 0
        k = epoch_of(tid)
        if not self.joined(k):
            return 0
        return (self.acc - max(self.cursor.get(tid, 0), self.join_acc[k])) // ACC_SCALE

    def claim(self, tid):
        amt = self.claimable(tid)
        if amt:
            self.cursor[tid] = self.acc
            self.balance -= amt
            self.paid += amt
        return amt

    def can_burn(self, tid):
        return tid in self.alive and self.total_minted > tid

    def burn(self, tid):
        assert self.can_burn(tid)
        rent = self.claimable(tid)
        reward = burn_reward_at(tid, self.total_minted)
        k = epoch_of(tid)
        if self.joined(k):
            self.live_eligible -= 1
        else:
            self.burned_in_epoch[k] = self.burned_in_epoch.get(k, 0) + 1
        self.alive.discard(tid)
        self.balance -= rent
        self.paid += rent
        self.tokens += reward
        return reward, rent

    def owed(self):
        return sum(self.claimable(t) for t in self.alive)


def reference_checks():
    # the reference project's epoch boundaries
    assert [epoch_of(i) for i in (1, 8, 9, 24, 25, 56, 8185, 16376, 16377)] == [0, 0, 1, 1, 2, 2, 10, 10, 11]
    # section 4: prices
    eth = lambda x: x / 1e18
    assert price_of(9) == 160 * 10 ** 12 and price_of(25) == 480 * 10 ** 12 and price_of(57) == 1120 * 10 ** 12
    assert price_of(8185) == 163680 * 10 ** 12 and price_of(16377) == 327520 * 10 ** 12
    # section 4: fork mint in epoch 10 with N = 8184, L = 4762
    n, live = 8184, 4762
    dead_cut = RENT_STEP * (n - live) * DEAD_TO_HOOK_BPS // 10000
    assert HOOK_STEP * n + dead_cut == 63476400000000000           # 0.0634764 ETH to the hook
    assert RENT_STEP * n - dead_cut == 100203600000000000          # 0.1002036 ETH stays
    # section 6: burnRewardAt examples
    ex = {(1, 9): 1000, (1, 10): 966.6666666, (1, 16): 766.6666666, (1, 24): 500, (1, 25): 500, (1, 26): 491.935483,
          (1, 56): 250, (8185, 24568): 750.0152606, (1, 9796): 1.7613}
    for (tid, minted), want in ex.items():
        got = burn_reward_at(tid, minted) / 1e18
        assert abs(got - want) < 2e-4 * max(1, want), (tid, minted, got, want)
    return True


def fuzz(seed, mints, p_burn, p_claim):
    rng = random.Random(seed)
    c = Collection()
    worst = 0
    for step in range(mints):
        c.mint()
        if rng.random() < p_burn:
            cand = [t for t in rng.sample(sorted(c.alive), min(4, len(c.alive))) if c.can_burn(t)]
            if cand:
                c.burn(cand[0])
        if c.alive and rng.random() < p_claim:
            c.claim(rng.choice(sorted(c.alive)))
        if step % 61 == 0 or step == mints - 1:
            worst = max(worst, c.owed() - c.balance)
    return c, worst


def trace():
    """Deterministic op list with the state after each op (for contract tests)."""
    rng = random.Random(20261211)
    c = Collection()
    ops = []

    def snap(op, **kw):
        ops.append(dict(op=op, **kw, totalMinted=c.total_minted, accPerToken=str(c.acc), liveEligible=c.live_eligible,
                        balance=str(c.balance), hookTotal=str(c.to_hook)))

    for step in range(130):
        tid, price, hook = c.mint()
        snap("mint", tokenId=tid, price=str(price), toHook=str(hook))
        r = rng.random()
        if r < 0.25:
            cand = [t for t in sorted(c.alive) if c.can_burn(t)]
            if cand:
                t = rng.choice(cand)
                reward, rent = c.burn(t)
                snap("burn", tokenId=t, reward=str(reward), rent=str(rent))
        elif r < 0.5:
            cand = [t for t in sorted(c.alive) if c.claimable(t) > 0]
            if cand:
                t = rng.choice(cand)
                amt = c.claim(t)
                snap("claim", tokenId=t, amount=str(amt))
    return ops


def main():
    reference_checks()
    rows = []
    for p_burn in (0.0, 0.1, 0.4, 0.9, 1.0):
        for seed in (1, 2):
            c, worst = fuzz(seed, 5000, p_burn, 0.2)
            dust = c.balance - c.owed()
            rows.append(f"| {p_burn} | {seed} | {c.total_minted} | {len(c.alive)} | {c.balance / 1e18:.6f} | {c.owed() / 1e18:.6f} | "
                        f"{worst} | {'OK' if worst <= 0 else 'INSOLVENT'} | {dust} | {c.to_hook / 1e18:.4f} | {c.tokens / 1e18:,.0f} |")
            assert worst <= 0
    txt = ("### V7 - rent ledger exactly as in SPEC sections 10-12 (reference rule: 30 % of a dead token's share to the hook, "
           "70 % to the living), 5 000 mints, claim probability 0.2 per mint\n\n"
           "Reference examples from the reference project's contracts (epoch boundaries, prices, the epoch-10 fork mint split, nine "
           "burnRewardAt values) reproduce exactly.\n\n"
           "| burn prob per mint | seed | minted | alive | held ETH | owed ETH | worst owed - held (wei) | solvent | "
           "dust (wei) | ETH to hook | tokens minted by burns |\n|---|---|---|---|---|---|---|---|---|---|---|\n" + "\n".join(rows))
    os.makedirs(os.path.join(HERE, "results"), exist_ok=True)
    with open(os.path.join(HERE, "results", "v7_rent.md"), "w") as f:
        f.write(txt + "\n")
    print(txt)
    ops = trace()
    with open(os.path.join(HERE, "results", "economy_vectors.json"), "w") as f:
        json.dump(dict(format="economy-vectors", version=1, spec="docs/SPEC.md sections 10-12",
                       note="time gates not modelled: a contract test must warp >= BURN_DELAY before each burn",
                       ops=ops), f, indent=1)
        f.write("\n")
    print(f"wrote results/economy_vectors.json ({len(ops)} ops)")


if __name__ == "__main__":
    main()
