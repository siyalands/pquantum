"""
PQuantum mining-rule simulator (task A5).

Discrete time, one step per 12 s block. Each honest miner works on its own lock
(lock derived from its address), so miners never race for the same puzzle.

Work model
----------
* Expected work to solve a b-bit lock with Pollard rho is proportional to
  2^(b/2). We measure work in "core-seconds": one browser core (WASM) solves a
  48-bit lock in CORE_W48 = 10 s on average (A3's calibration target). So
  work(b) = 10 * 2^((b-48)/2) core-seconds. Changing this constant only shifts
  every level by a constant; conclusions do not depend on it.
* The work actually needed for one lock is random. Pollard rho is a birthday
  process: the number of steps until the first collision is Rayleigh
  distributed (increasing hazard -> progress accumulates, NOT memoryless).
  We draw need = work(b) * R, R ~ Rayleigh with mean 1.
* A finished solution never expires. It is accepted at any later time when its
  level is >= the level required from that address at submission time.

Rules (the "locked" controller of the original project plan)
------------------------------------------------------------
required(addr, t) = max(base, floor_eff) + 2 * combine(s_net(t), s_addr(t))
  floor        = START_BITS + 2 * epoch;  epochs hold 8, 16, 32 ... mints
  floor_eff    = floor - 2 if no mint for >= 60 min (idle failsafe), else floor
  base         = retargeted every 8 mints:
                 delta = round(2*log2(60 / mean interval of last 8 mints)),
                 clamped to [-2, +4], never below floor.  (The plan does not
                 give the exact formula; this is the natural one: +2 bits per
                 halving of the pace.)
  streak       = stored value s and time of last increment; effective value
                 s_eff(t) = max(0, s - floor((t - t_last)/cool)); on a mint
                 s <- min(cap, s_eff + 1). One for the network, one per address.
                 combine = sum (default) or max - the plan is ambiguous.
One mint per block. If several miners hold eligible solutions in a block one is
picked uniformly at random among miners (priority miners first: models an
attacker paying a higher priority fee).

Alternative controller "asert" (recommended in REPORT.md)
---------------------------------------------------------
A real-valued level ell that rises 2/kappa bits per mint and falls 2/kappa bits
per 60 s (i.e. exponential, ASERT-style, tracking the 60 s schedule), read out
as round(ell), never below floor_eff. Optionally combined with a short streak.

All randomness flows from one numpy Generator (seeded).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List, Optional

import numpy as np

BLOCK = 12.0
CORE_W48 = 10.0
RAYLEIGH_K = 2.0 / math.sqrt(math.pi)  # sqrt(-ln U) * K has mean 1

# Calibration: one core solves a REF_BITS lock in REF_SEC seconds on average.
# Default (48, 10 s) is the A5 assumption. miner/BENCHMARK.md measured about
# 8-11 s at 54 bits on one core; controller_validation.py calls
# set_calibration(54, 10.0) to use that.
REF_BITS = 48.0
REF_SEC = CORE_W48


def set_calibration(bits, seconds):
    global REF_BITS, REF_SEC
    REF_BITS = float(bits)
    REF_SEC = float(seconds)


def work(b):
    """Expected work (core-seconds) to solve a lock at level b."""
    return REF_SEC * np.power(2.0, (np.asarray(b, dtype=float) - REF_BITS) / 2.0)


def equilibrium_level(total_cores, target=60.0):
    """Real-valued level at which total hashrate yields one solution per target."""
    return REF_BITS + 2.0 * math.log2(total_cores * target / REF_SEC)


def personal_level(rate, seconds):
    """Level a miner of `rate` cores solves in `seconds` on average."""
    return REF_BITS + 2.0 * np.log2(np.maximum(rate, 1e-9) * seconds / REF_SEC)


def epoch_of(minted):
    """Epoch index of the next mint given `minted` already minted (8,16,32,...)."""
    k = 0
    end = 8
    while minted >= end:
        k += 1
        end += 8 * 2 ** k
    return k


def epoch_end(k):
    """Total supply at the end of epoch k."""
    return 8 * (2 ** (k + 1) - 1)


def entry_price(k):
    if k == 0:
        return 0.000069
    return 8 * (2 ** k - 1) * 0.00002


@dataclass
class Rules:
    start_bits: int = 48
    target: float = 60.0
    controller: str = "locked"      # "locked" | "asert"
    # window retarget (locked)
    retarget_every: int = 8
    up_clamp: int = 4
    down_clamp: int = 2
    retarget_use_work: bool = False  # True: measure work actually submitted, not count
    # asert
    asert_kappa: float = 8.0         # mints ahead of schedule per +2 bits
    asert_init_offset: float = 0.0   # launch: controller starts this many bits above the floor
    asert_readout: str = "round"     # "round" (A5 report) | "ceil" (SPEC: accept iff b >= level)
    # SPEC variant of the idle relief: after `relief_grace` s without a mint the floor itself
    # decays at the controller's rate (2/kappa bits per target), by at most `relief_max` bits,
    # never below start_bits. "step" is the A5 model (floor - 2 after idle_failsafe).
    relief: str = "step"             # "step" | "ramp" | "none"
    relief_grace: float = 3600.0
    relief_max: float = 2.0
    # launch: minting opens at t = open_at (seconds); before that miners may pre-solve.
    open_at: float = 0.0
    # launch policy: a miner never aims above the level it solves in `reach_sec` on average
    # (0 = off: always aim at the required level, the steady-state policy).
    reach_sec: float = 0.0
    # streak
    net_streak: bool = True
    addr_streak: bool = True
    streak_combine: str = "sum"      # "sum" | "max"
    streak_cool: float = 60.0
    streak_cap: int = 16
    streak_carry: bool = False       # True: cooling keeps the partial step (exact 1 step per cool s);
                                     # False: the cooling timer restarts at every mint (naive storage)
    # failsafe
    idle_failsafe: float = 3600.0


@dataclass
class Population:
    rate: np.ndarray                 # cores per miner
    margin: np.ndarray               # extra bits above the chosen reference
    mode: np.ndarray                 # 0 = base+m, 1 = required(now)+m
    hold_cap: np.ndarray             # max solutions held at once
    abandon: np.ndarray              # bool: abandon job when base rises above it
    priority: np.ndarray             # bool: wins block ties (attacker)
    fixed_level: np.ndarray          # -1 or a fixed level (attacker with table)
    fixed_boost: np.ndarray          # rate multiplier when mining at fixed_level
    single_address: np.ndarray       # bool: per-address streak applies


def make_population(n, rng, alpha=1.3, xmin=1.0, cap=1000.0, margin=0, mode=0,
                    hold_cap=2, abandon=False):
    u = rng.random(n)
    rate = np.minimum(cap, xmin * (1.0 - u) ** (-1.0 / alpha))
    return Population(
        rate=rate,
        margin=np.full(n, margin, dtype=float),
        mode=np.full(n, mode, dtype=int),
        hold_cap=np.full(n, hold_cap, dtype=int),
        abandon=np.full(n, abandon, dtype=bool),
        priority=np.zeros(n, dtype=bool),
        fixed_level=np.full(n, -1, dtype=int),
        fixed_boost=np.ones(n),
        single_address=np.ones(n, dtype=bool),
    )


def add_miner(pop, rate, margin=0, mode=0, hold_cap=2, abandon=False, priority=False,
              fixed_level=-1, fixed_boost=1.0, single_address=True):
    def cat(a, v, dt=None):
        return np.concatenate([a, np.array([v], dtype=dt or a.dtype)])
    return Population(
        rate=cat(pop.rate, rate), margin=cat(pop.margin, margin), mode=cat(pop.mode, mode),
        hold_cap=cat(pop.hold_cap, hold_cap), abandon=cat(pop.abandon, abandon),
        priority=cat(pop.priority, priority), fixed_level=cat(pop.fixed_level, fixed_level),
        fixed_boost=cat(pop.fixed_boost, fixed_boost),
        single_address=cat(pop.single_address, single_address)), len(pop.rate)


@dataclass
class Injection:
    """Pre-solved solutions handed to miner `miner` at time t (hoard / burst)."""
    t: float
    miner: int
    levels: List[int]


@dataclass
class Result:
    mint_t: np.ndarray
    mint_miner: np.ndarray
    mint_level: np.ndarray
    mint_req: np.ndarray
    mint_base: np.ndarray
    mint_snet: np.ndarray
    mint_epoch: np.ndarray
    mint_lat: np.ndarray       # seconds from solution found to mint
    sample_t: np.ndarray
    sample_base: np.ndarray
    sample_req: np.ndarray
    work_total: float
    work_minted: float
    work_dead: float
    work_abandoned: float
    work_held_end: float
    work_partial_end: float
    work_idle: float
    work_excess: float   # sum over mints of work(level) - work(required): overshoot
    held_end_count: int
    rate: np.ndarray
    eth_in: float
    rules: Rules


def simulate(rules: Rules, pop: Population, hours: float, seed: int,
             rate_schedule=None, injections: Optional[List[Injection]] = None,
             max_mints: Optional[int] = None) -> Result:
    """Run the simulation.

    rate_schedule(t) -> multiplier on every honest miner's rate (churn tests).
    """
    rng = np.random.default_rng(seed)
    n = len(pop.rate)
    nblocks = int(hours * 3600 / BLOCK)
    injections = sorted(injections or [], key=lambda x: x.t)
    inj_i = 0

    S = rules.start_bits
    base = S
    ell = float(S) + rules.asert_init_offset   # asert state
    minted = 0
    epoch = 0
    floor = S
    last_mint_t = rules.open_at
    window_start_t = rules.open_at
    window_work = 0.0
    s_net, t_net = 0, 0.0
    s_addr = np.zeros(n, dtype=int)
    t_addr = np.zeros(n)
    eth_in = 0.0

    # jobs
    job_level = np.full(n, S, dtype=int)
    need = work(job_level) * RAYLEIGH_K * np.sqrt(-np.log(rng.random(n)))
    done = np.zeros(n)
    held_count = np.zeros(n, dtype=int)

    # held solutions (grow-able arrays)
    h_miner = np.zeros(0, dtype=int)
    h_level = np.zeros(0, dtype=int)
    h_work = np.zeros(0)
    h_alive = np.zeros(0, dtype=bool)
    h_tf = np.zeros(0)

    rec = {k: [] for k in ("t", "miner", "level", "req", "base", "snet", "epoch", "lat")}
    samp_t, samp_base, samp_req = [], [], []
    W = dict(total=0.0, minted=0.0, dead=0.0, abandoned=0.0, idle=0.0, excess=0.0)

    is_honest_fixed = pop.fixed_level >= 0

    def eff_floor(t):
        """Effective floor, real-valued (the 'ramp' relief is continuous)."""
        idle = max(0.0, t - last_mint_t)
        if rules.relief == "none":
            return float(floor)
        if rules.relief == "ramp":
            cut = min(rules.relief_max,
                      max(0.0, idle - rules.relief_grace) * (2.0 / rules.asert_kappa) / rules.target)
            return max(float(S), floor - cut)
        return float(floor - 2 if idle >= rules.idle_failsafe and epoch > 0 else floor)

    def asert_level(t):
        """Real-valued controller level at time t (already clamped to the effective floor)."""
        lv = ell - (2.0 / rules.asert_kappa) * (max(0.0, t - last_mint_t) / rules.target)
        return max(eff_floor(t), lv)

    def cur_level(t):
        flr = eff_floor(t)
        fl = int(math.ceil(flr - 1e-9))
        if rules.controller == "asert":
            lv = asert_level(t)
            if rules.asert_readout == "ceil":
                return int(math.ceil(lv - 1e-9)), fl
            return max(fl, int(round(lv))), fl
        return max(base, fl), fl

    def new_tl(s_old, tl, t):
        if not rules.streak_carry:
            return t
        k = int((t - tl) // rules.streak_cool)
        return tl + k * rules.streak_cool if s_old - k > 0 else t

    def streak_eff(s, tl, t):
        return np.maximum(0, s - np.floor((t - tl) / rules.streak_cool).astype(int))

    def choose_level(idx, t, lvl):
        sn = int(streak_eff(s_net, t_net, t)) if rules.net_streak else 0
        sa = streak_eff(s_addr[idx], t_addr[idx], t) if rules.addr_streak else 0 * idx
        sa = np.where(pop.single_address[idx], sa, 0)
        st = (sn + sa) if rules.streak_combine == "sum" else np.maximum(sn, sa)
        ref = np.where(pop.mode[idx] == 1, lvl + 2 * st, lvl)
        L = (ref + pop.margin[idx]).astype(int)
        if rules.reach_sec > 0:
            reach = np.floor(personal_level(pop.rate[idx], rules.reach_sec)).astype(int)
            L = np.maximum(S, np.minimum(L, reach))
        L = np.where(pop.fixed_level[idx] >= 0, pop.fixed_level[idx], L)
        return L

    def sample_need(L):
        return work(L) * RAYLEIGH_K * np.sqrt(-np.log(rng.random(len(L))))

    for b in range(nblocks):
        t = (b + 1) * BLOCK
        lvl, fl = cur_level(t)

        # ---- injections (hoards handed over) ----
        while inj_i < len(injections) and injections[inj_i].t <= t:
            inj = injections[inj_i]
            k = len(inj.levels)
            h_miner = np.concatenate([h_miner, np.full(k, inj.miner)])
            h_level = np.concatenate([h_level, np.array(inj.levels, dtype=int)])
            h_work = np.concatenate([h_work, work(inj.levels)])
            h_alive = np.concatenate([h_alive, np.ones(k, dtype=bool)])
            h_tf = np.concatenate([h_tf, np.full(k, t)])
            inj_i += 1

        # ---- mining progress ----
        mult = rate_schedule(t) if rate_schedule else 1.0
        eff_rate = pop.rate * mult
        eff_rate = np.where(is_honest_fixed & (job_level == pop.fixed_level),
                            pop.rate * pop.fixed_boost, eff_rate)
        dw = eff_rate * BLOCK
        W["total"] += float(np.sum(pop.rate * mult * BLOCK))  # raw ops spent
        done += dw

        # dead jobs (below effective floor forever) and abandon policy
        perm_fl = fl if rules.relief != "ramp" else floor - int(rules.relief_max)
        perm_fl = max(S, perm_fl)
        dead_job = job_level < perm_fl
        abandon = pop.abandon & (job_level < lvl) & ~dead_job
        restart = dead_job | abandon
        if restart.any():
            idx = np.nonzero(restart)[0]
            # count raw work lost (convert boosted work back to raw ops)
            boost = np.where(is_honest_fixed[idx] & (job_level[idx] == pop.fixed_level[idx]),
                             pop.fixed_boost[idx], 1.0)
            lost = np.minimum(done[idx], need[idx]) / boost
            W["dead"] += float(lost[dead_job[idx]].sum())
            W["abandoned"] += float(lost[abandon[idx]].sum())
            done[idx] = 0.0
            job_level[idx] = choose_level(idx, t, lvl)
            need[idx] = sample_need(job_level[idx])

        # completions. The hold cap counts only "usable" solutions (level >= the
        # current base level); parked solutions below base stay in the list (they
        # may become valid again if base falls) but do not stop the miner.
        usable = h_alive & (h_level >= lvl)
        held_count = np.bincount(h_miner[usable], minlength=n)
        new_m, new_l, new_w = [], [], []
        for _ in range(int(pop.hold_cap.max()) + 1):
            comp = (done >= need) & (held_count < pop.hold_cap)
            if not comp.any():
                break
            idx = np.nonzero(comp)[0]
            boost = np.where(is_honest_fixed[idx] & (job_level[idx] == pop.fixed_level[idx]),
                             pop.fixed_boost[idx], 1.0)
            new_m.append(idx)
            new_l.append(job_level[idx].copy())
            new_w.append(need[idx] / boost)
            done[idx] -= need[idx]
            held_count[idx] += 1
            job_level[idx] = choose_level(idx, t, lvl)
            need[idx] = sample_need(job_level[idx])
        capped = (done >= need) & (held_count >= pop.hold_cap)
        if capped.any():
            idx = np.nonzero(capped)[0]
            boost = np.where(is_honest_fixed[idx] & (job_level[idx] == pop.fixed_level[idx]),
                             pop.fixed_boost[idx], 1.0)
            W["idle"] += float(((done[idx] - need[idx]) / boost).sum())
            done[idx] = need[idx]
        if new_m:
            h_miner = np.concatenate([h_miner] + new_m)
            h_level = np.concatenate([h_level] + new_l)
            h_work = np.concatenate([h_work] + new_w)
            k = sum(len(x) for x in new_m)
            h_alive = np.concatenate([h_alive, np.ones(k, dtype=bool)])
            h_tf = np.concatenate([h_tf, np.full(k, t)])

        # held solutions below the effective floor are dead forever
        dead_h = h_alive & (h_level < perm_fl)
        if dead_h.any():
            W["dead"] += float(h_work[dead_h].sum())
            np.subtract.at(held_count, h_miner[dead_h], 1)
            h_alive[dead_h] = False

        # ---- mint selection (max one per block) ----
        if t >= rules.open_at and h_alive.any() and (max_mints is None or minted < max_mints):
            sn = int(streak_eff(s_net, t_net, t)) if rules.net_streak else 0
            if rules.addr_streak:
                sa_all = streak_eff(s_addr, t_addr, t)
                sa_all = np.where(pop.single_address, sa_all, 0)
            else:
                sa_all = np.zeros(n, dtype=int)
            sa = sa_all[h_miner]
            st = (sn + sa) if rules.streak_combine == "sum" else np.maximum(sn, sa)
            req = lvl + 2 * st
            elig = h_alive & (h_level >= req)
            if elig.any():
                em = h_miner[elig]
                pri = pop.priority[em]
                pool = np.unique(em[pri]) if pri.any() else np.unique(em)
                m = int(pool[rng.integers(len(pool))])
                cand = np.nonzero(elig & (h_miner == m))[0]
                j = cand[np.argmin(h_level[cand])]
                req_m = int(req[j])
                # ---- apply mint ----
                h_alive[j] = False
                held_count[m] -= 1
                W["minted"] += float(h_work[j])
                W["excess"] += float(work(h_level[j]) - work(req_m))
                eth_in += entry_price(epoch)
                rec["t"].append(t); rec["miner"].append(m); rec["level"].append(int(h_level[j]))
                rec["req"].append(req_m); rec["base"].append(lvl); rec["snet"].append(sn)
                rec["epoch"].append(epoch)
                rec["lat"].append(t - h_tf[j])
                if rules.controller == "asert":
                    if rules.relief == "step":   # A5 model, unchanged
                        lv = ell - (2.0 / rules.asert_kappa) * ((t - last_mint_t) / rules.target)
                        ell = max(float(fl), lv) + 2.0 / rules.asert_kappa
                    else:                        # SPEC: level = max(effective floor, decayed) + step
                        ell = asert_level(t) + 2.0 / rules.asert_kappa
                if rules.net_streak:
                    s_net_old = s_net
                    s_net = min(rules.streak_cap, sn + 1)
                    t_net = new_tl(s_net_old, t_net, t)
                if rules.addr_streak and pop.single_address[m]:
                    t_addr[m] = new_tl(int(s_addr[m]), float(t_addr[m]), t)
                    s_addr[m] = min(rules.streak_cap, int(sa_all[m]) + 1)
                minted += 1
                last_mint_t = t
                window_work += float(work(h_level[j]))
                # epoch
                new_epoch = epoch_of(minted)
                if new_epoch != epoch:
                    epoch = new_epoch
                    floor = S + 2 * epoch
                    base = max(base, floor)
                    if rules.controller == "asert":
                        ell = max(ell, float(floor))
                # window retarget
                if rules.controller == "locked" and minted % rules.retarget_every == 0:
                    span = t - window_start_t
                    if rules.retarget_use_work:
                        # pick level whose work makes the observed work-rate hit the target
                        rate_est = window_work / max(span, BLOCK)
                        want = 48.0 + 2.0 * math.log2(rate_est * rules.target / CORE_W48)
                        delta = int(round(want - base))
                    else:
                        avg = span / rules.retarget_every
                        delta = int(round(2.0 * math.log2(rules.target / max(avg, 1e-9))))
                    delta = max(-rules.down_clamp, min(rules.up_clamp, delta))
                    base = max(floor, base + delta)
                    window_start_t = t
                    window_work = 0.0
        if b % 25 == 0:
            samp_t.append(t)
            samp_base.append(cur_level(t)[0])
            samp_req.append(cur_level(t)[0] + 2 * (int(streak_eff(s_net, t_net, t)) if rules.net_streak else 0))
        # compact
        if len(h_alive) > 4096 and (~h_alive).sum() > len(h_alive) // 2:
            keep = h_alive
            h_miner, h_level, h_work, h_alive, h_tf = h_miner[keep], h_level[keep], h_work[keep], h_alive[keep], h_tf[keep]

    boost_end = np.where(is_honest_fixed & (job_level == pop.fixed_level), pop.fixed_boost, 1.0)
    return Result(
        mint_t=np.array(rec["t"]), mint_miner=np.array(rec["miner"], dtype=int),
        mint_level=np.array(rec["level"]), mint_req=np.array(rec["req"]),
        mint_base=np.array(rec["base"]), mint_snet=np.array(rec["snet"]),
        mint_epoch=np.array(rec["epoch"]), mint_lat=np.array(rec["lat"]),
        sample_t=np.array(samp_t), sample_base=np.array(samp_base), sample_req=np.array(samp_req),
        work_total=W["total"], work_minted=W["minted"], work_dead=W["dead"],
        work_abandoned=W["abandoned"], work_held_end=float(h_work[h_alive].sum()),
        work_partial_end=float((np.minimum(done, need) / boost_end).sum()),
        work_idle=W["idle"], work_excess=W["excess"],
        held_end_count=int(h_alive.sum()), rate=pop.rate, eth_in=eth_in, rules=rules)


# ---------------------------------------------------------------- analysis
def pace_stats(res: Result, t0=0.0, t1=None):
    t = res.mint_t
    if t1 is None:
        t1 = t[-1] if len(t) else 0
    sel = (t > t0) & (t <= t1)
    tt = t[sel]
    if len(tt) < 3:
        return dict(n=len(tt), mean=float("nan"), cv=float("nan"), p10=float("nan"), p90=float("nan"))
    d = np.diff(tt)
    return dict(n=len(tt), mean=(t1 - t0) / max(len(tt), 1), cv=float(d.std() / d.mean()),
                p10=float(np.percentile(d, 10)), p90=float(np.percentile(d, 90)),
                med=float(np.median(d)))


def convergence_time(res: Result, target=60.0, tol=0.25, window=16):
    """First time after which the rolling mean of `window` intervals stays within
    target*(1 +- tol) for at least 2 hours (or to the end of the run)."""
    t = res.mint_t
    if len(t) < window + 2:
        return float("nan")
    d = np.diff(t)
    roll = np.convolve(d, np.ones(window) / window, mode="valid")
    ok = (roll > target * (1 - tol)) & (roll < target * (1 + tol))
    tend = t[window:]
    # last bad index
    bad = np.nonzero(~ok)[0]
    if len(bad) == 0:
        return float(t[window])
    lb = bad[-1]
    if lb + 1 >= len(ok):
        return float("nan")
    return float(tend[lb + 1])


def fairness(res: Result, top_frac=0.01):
    """(hash share, mint share) of the top `top_frac` miners by rate, and the
    ratio for the bottom half."""
    r = res.rate
    n = len(r)
    order = np.argsort(-r)
    k = max(1, int(round(n * top_frac)))
    top = order[:k]
    bottom = order[n // 2:]
    mints = np.bincount(res.mint_miner, minlength=n)
    tot = max(mints.sum(), 1)
    return dict(top_hash=r[top].sum() / r.sum(), top_mint=mints[top].sum() / tot,
                bot_hash=r[bottom].sum() / r.sum(), bot_mint=mints[bottom].sum() / tot)
