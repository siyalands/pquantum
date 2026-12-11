"""
Experiments for questions 1-4 of task A5. Every run is seeded.

    python3 experiments.py all          # everything (~15-25 min on a laptop)
    python3 experiments.py q1 q2 ...    # a subset: q1 q1b q1c q2 q3 q4

Each experiment prints a markdown table and writes it to results/<name>.md.
Miner population: power-law (Pareto alpha=1.3, min 1 core, cap 1000 cores);
see model.make_population. Honest-miner policies:
  ui      : mine at the level required right now (base + streak) - what a naive
            miner UI shows as "current level"
  patient : mine at max(base, floor) and wait for the streak to cool
"""
from __future__ import annotations

import math
import os
import sys
import time

import numpy as np

from model import (Injection, Rules, add_miner, convergence_time, epoch_end, equilibrium_level,
                   fairness, make_population, pace_stats, simulate, work)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "results")

LOCKED = Rules()
ASERT8 = Rules(controller="asert", asert_kappa=8, net_streak=False, addr_streak=False)
POLICY = {"ui": dict(mode=1, margin=0, hold_cap=8), "patient": dict(mode=0, margin=0, hold_cap=8)}
ASERT8S = Rules(controller="asert", asert_kappa=8, streak_cool=24, streak_carry=True, addr_streak=False)


def write(name, text):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name + ".md"), "w") as f:
        f.write(text + "\n")
    print(text)
    print()


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    for r in rows:
        out.append("| " + " | ".join(str(x) for x in r) + " |")
    return "\n".join(out)


def f1(x):
    return "nan" if x != x else f"{x:.1f}"


def f2(x):
    return "nan" if x != x else f"{x:.2f}"


def level_jitter(res, t0):
    """Std-dev (bits) of the level actually submitted, around a 60-mint rolling median."""
    sel = res.mint_t > t0
    lv = res.mint_level[sel].astype(float)
    if len(lv) < 80:
        return float("nan")
    med = np.array([np.median(lv[max(0, i - 30):i + 30]) for i in range(len(lv))])
    return float(np.std(lv - med))


def summarize(res, pop, t0):
    s = pace_stats(res, t0, res.mint_t[-1] if len(res.mint_t) else t0)
    sel = res.mint_t > t0
    fr = fairness(res)
    return dict(
        eq=equilibrium_level(pop.rate.sum()), pace=s["mean"], cv=s["cv"],
        base=float(np.mean(res.mint_base[sel])) if sel.any() else float("nan"),
        lvl=float(np.mean(res.mint_level[sel])) if sel.any() else float("nan"),
        snet=float(np.mean(res.mint_snet[sel])) if sel.any() else float("nan"),
        s0=float(np.mean(res.mint_snet[sel] == 0)) if sel.any() else float("nan"),
        idle=100 * res.work_idle / res.work_total,
        dead=100 * res.work_dead / res.work_total,
        excess=100 * res.work_excess / max(res.work_minted, 1e-9),
        top=fr["top_mint"] / fr["top_hash"], bot=fr["bot_mint"] / fr["bot_hash"],
        jit=level_jitter(res, t0), conv=level_convergence(res, pop))


def level_convergence(res, pop, tol=2.0):
    """Hours until the hourly mean minted level first comes within `tol` bits of the
    equilibrium level of the whole network (nan if never)."""
    eq = equilibrium_level(pop.rate.sum())
    h = 0
    while h * 3600 < (res.mint_t[-1] if len(res.mint_t) else 0):
        sel = (res.mint_t > h * 3600) & (res.mint_t <= (h + 1) * 3600)
        if sel.any() and np.mean(res.mint_level[sel]) >= eq - tol:
            return float(h + 1)
        h += 1
    return float("nan")


def avg(dicts):
    keys = dicts[0].keys()
    return {k: float(np.nanmean([d[k] for d in dicts])) for k in keys}


# --------------------------------------------------------------------- Q1
def q1():
    """Locked rules: N x START_BITS x policy, 24 h, 2 seeds."""
    rows = []
    for S in (48, 56, 64):
        for N in (10, 100, 1000, 10000):
            for pol in ("ui", "patient"):
                ds = []
                for seed in (1, 2):
                    rng = np.random.default_rng(100 + seed)
                    pop = make_population(N, rng, **POLICY[pol])
                    res = simulate(Rules(start_bits=S), pop, 24, seed=seed)
                    ds.append(summarize(res, pop, 4 * 3600))
                d = avg(ds)
                rows.append([S, N, pol, f1(d["eq"]), f1(d["pace"]), f2(d["cv"]), f1(d["base"]),
                             f1(d["snet"]), f1(d["lvl"]), f"{100*d['s0']:.0f}%", f"{d['idle']:.0f}%",
                             f"{d['excess']:.0f}%", f2(d["top"]), f2(d["bot"])])
    hdr = ["START", "N", "policy", "eq level", "pace s", "CV", "mean base", "mean s_net",
           "mean minted lvl", "mints at s=0", "idle hash", "overshoot", "top1% mint/hash",
           "bottom50% mint/hash"]
    write("q1_locked_grid", "### Q1a - locked rules, hours 4-24, mean of 2 seeds\n\n" + table(hdr, rows))


def q1b():
    """Controller comparison at N=1000 and N=10000, START 48, 72 h."""
    ctrls = [
        ("locked (plan)", LOCKED),
        ("locked, streak keeps partial cooling", Rules(streak_carry=True)),
        ("locked, streak cool 24 s", Rules(streak_cool=24)),
        ("locked, no streak", Rules(net_streak=False, addr_streak=False)),
        ("ASERT k=4", Rules(controller="asert", asert_kappa=4, net_streak=False, addr_streak=False)),
        ("ASERT k=8", ASERT8),
        ("ASERT k=16", Rules(controller="asert", asert_kappa=16, net_streak=False, addr_streak=False)),
        ("ASERT k=8 + 1-block streak", ASERT8S),
    ]
    rows = []
    for N in (1000, 10000):
        for name, R in ctrls:
            for pol in ("ui", "patient"):
                ds = []
                for seed in (1, 2):
                    rng = np.random.default_rng(200 + seed)
                    pop = make_population(N, rng, **POLICY[pol])
                    res = simulate(R, pop, 72 if N == 1000 else 48, seed=seed)
                    ds.append(summarize(res, pop, 12 * 3600))
                d = avg(ds)
                rows.append([N, name, pol, f1(d["eq"]), f1(d["pace"]), f2(d["cv"]), f1(d["lvl"]),
                             f2(d["jit"]), f"{d['idle']:.0f}%", f"{d['excess']:.0f}%",
                             f1(d["conv"]), f2(d["top"]), f2(d["bot"])])
    hdr = ["N", "controller", "policy", "eq", "pace s", "CV", "mean minted lvl", "lvl jitter (bits)",
           "idle hash", "overshoot", "h until lvl >= eq-2", "top1% mint/hash", "bottom50% mint/hash"]
    write("q1b_controllers", "### Q1b - controller comparison, START 48, after hour 12, 2 seeds\n\n"
          + table(hdr, rows))


def q1c():
    """Long run + shocks: level trajectory and hashrate drop/spike."""
    rows = []
    N = 1000
    for name, R, pol in (("locked", LOCKED, "ui"), ("ASERT k=8", ASERT8, "patient"),
                         ("ASERT k=8 + 1-block streak, start S+16",
                          Rules(controller="asert", asert_kappa=8, streak_cool=24, streak_carry=True, addr_streak=False,
                                asert_init_offset=16), "patient")):
        rng = np.random.default_rng(301)
        pop = make_population(N, rng, **POLICY[pol])
        res = simulate(R, pop, 24 * 7, seed=3)
        eq = equilibrium_level(pop.rate.sum())
        for h0, h1 in ((0, 1), (1, 3), (3, 6), (6, 12), (12, 24), (24, 48), (48, 96), (96, 168)):
            sel = (res.mint_t > h0 * 3600) & (res.mint_t <= h1 * 3600)
            s = pace_stats(res, h0 * 3600, h1 * 3600)
            rows.append([name, f"{h0}-{h1}", f1(eq), f1(s["mean"]),
                         f1(np.mean(res.mint_level[sel])) if sel.any() else "-",
                         f1(np.mean(res.mint_base[sel])) if sel.any() else "-",
                         int(np.max(res.mint_epoch[sel])) if sel.any() else "-"])
    hdr = ["controller", "hours", "eq", "pace s", "mean minted lvl", "mean base", "epoch"]
    txt = "### Q1c - 7-day trajectory, N=1000, START 48\n\n" + table(hdr, rows)

    # shocks
    rows = []
    for shock, sched in (("drop to 10% at 24h", lambda t: 0.1 if t > 86400 else 1.0),
                         ("x10 at 24h", lambda t: 10.0 if t > 86400 else 1.0)):
        for name, R, pol in (("locked", LOCKED, "ui"), ("ASERT k=8", ASERT8, "patient")):
            rng = np.random.default_rng(302)
            pop = make_population(N, rng, **POLICY[pol])
            res = simulate(R, pop, 48, seed=4, rate_schedule=sched)
            cells = [shock, name]
            for h0, h1 in ((20, 24), (24, 25), (25, 27), (27, 30), (30, 36), (36, 48)):
                cells.append(f1(pace_stats(res, h0 * 3600, h1 * 3600)["mean"]))
            rows.append(cells)
    hdr = ["shock", "controller", "pace 20-24h", "24-25h", "25-27h", "27-30h", "30-36h", "36-48h"]
    txt += "\n\n### Q1d - hashrate shocks (N=1000), mean interval in seconds\n\n" + table(hdr, rows)
    write("q1c_trajectory_shocks", txt)


# --------------------------------------------------------------------- Q2
def q2():
    """Mixed margins in one population: who gets more mints per unit of hash?"""
    margins = np.array([0, 1, 2, 4])
    rows = []
    scen = [
        ("S48 N1000 14d (floor never binds)", 48, 1000, 24 * 14),
        ("S60 N100 7d (floor binds from epoch ~5)", 60, 100, 24 * 7),
    ]
    for sname, S, N, hours in scen:
        for name, R, mode in (("locked", Rules(start_bits=S), 1),
                              ("ASERT k=8", Rules(start_bits=S, controller="asert", asert_kappa=8,
                                                  net_streak=False, addr_streak=False), 0)):
            rng = np.random.default_rng(400)
            pop = make_population(N, rng, mode=mode)
            mi = rng.integers(0, len(margins), N)
            pop.margin = margins[mi].astype(float)
            res = simulate(R, pop, hours, seed=5)
            mints = np.bincount(res.mint_miner, minlength=N)
            small = pop.rate < 3
            big = pop.rate >= 30
            for k, m in enumerate(margins):
                g = mi == k
                cells = [sname, name, f"+{m}"]
                for sub in (g, g & small, g & big):
                    hs = pop.rate[sub].sum() / pop.rate.sum()
                    ms = mints[sub].sum() / max(mints.sum(), 1)
                    cells.append(f2(ms / hs) if hs > 0 else "-")
                sel = np.isin(res.mint_miner, np.nonzero(g)[0])
                cells.append(f1(np.median(res.mint_lat[sel]) / 60) if sel.any() else "-")
                rows.append(cells)
            rows.append([sname, name, "all", f"dead {100*res.work_dead/res.work_total:.1f}%",
                         f"held-at-end {100*res.work_held_end/res.work_total:.1f}%",
                         f"in-progress-at-end {100*res.work_partial_end/res.work_total:.1f}%",
                         f"pace {pace_stats(res, 12*3600)['mean']:.0f}s"])
    hdr = ["scenario", "controller", "margin bits", "mint/hash all", "mint/hash small (<3 cores)",
           "mint/hash big (>=30 cores)", "median wait found->mint (min)"]
    write("q2_margins", "### Q2 - margin policy (each miner gets a random margin; same run)\n\n"
          + table(hdr, rows))


# --------------------------------------------------------------------- Q3
def burst_cost_locked(K, cool=60.0, cap=16, carry=False):
    """Closed form: work of a K-mint burst in consecutive blocks under the network
    streak (starting from s=0), in units of one mint at the s=0 level."""
    s, tl, tot = 0, 0.0, 0.0
    for j in range(K):
        t = j * 12.0
        se = max(0, s - int((t - tl) // cool))
        tot += 2.0 ** se
        k = int((t - tl) // cool)
        tl = (tl + k * cool if (carry and s - k > 0) else t)
        s = min(cap, se + 1)
    return tot / K


def q3():
    """Hoard + burst: attacker hands in K pre-solved locks on K fresh addresses."""
    rows = []
    N = 1000
    K = 32
    T_INJ = 24 * 3600
    for name, R, pol, kappa in (("locked", LOCKED, "ui", None), ("ASERT k=8", ASERT8, "patient", 8),
                                ("ASERT k=8 + 1-block streak", ASERT8S, "patient", 8)):
        for variant in ("control", "flat", "deep staircase"):
            agg = []
            for seed in (1, 2, 3):
                rng = np.random.default_rng(500 + seed)
                pop = make_population(N, rng, **POLICY[pol])
                pop, att = add_miner(pop, rate=0.0, priority=True, single_address=False, hold_cap=0)
                pre = simulate(R, pop, 24, seed=seed)
                last = pre.mint_t > T_INJ - 3600
                L = int(round(np.median(pre.mint_level[last])))       # typical level paid
                Lreq = float(np.median(pre.mint_req[last]))
                if variant == "control":
                    levels = []
                elif variant == "flat":
                    levels = [L] * K
                else:   # every level the attacker might need, he uses the cheapest valid one
                    if kappa is None:
                        levels = list(range(L - 16, L + 2 * K + 1))
                    else:
                        levels = [L + int(math.ceil(2.0 * j / kappa)) for j in range(K + 8)]
                inj = [Injection(T_INJ, att, levels)] if levels else []
                res = simulate(R, pop, 30, seed=seed, injections=inj)
                after = res.mint_t > T_INJ
                am = res.mint_miner == att
                burst = am & (res.mint_t <= T_INJ + 1800)
                honest_3h = (~am) & after & (res.mint_t <= T_INJ + 3 * 3600)
                used = res.mint_level[am]
                cost = float(work(used).sum() / (len(used) * work(L))) if len(used) else float("nan")
                win = after & (res.mint_t <= T_INJ + 3 * 3600)
                agg.append(dict(nsol=len(levels), burst=burst.sum(), total=am.sum(), honest3=honest_3h.sum(), cost=cost,
                                lmax=float(res.mint_req[win].max()) - Lreq if win.any() else 0.0,
                                pace=pace_stats(res, T_INJ + 1800, T_INJ + 6 * 3600)["mean"]))
            d = avg(agg)
            rows.append([name, variant, int(d["nsol"]), f1(d["burst"]), f1(d["total"]),
                         f1(d["honest3"]), f2(d["cost"]) if d["cost"] == d["cost"] else "-",
                         f1(d["lmax"]), f1(d["pace"])])
    hdr = ["controller", "hoard", "solutions handed over", "hoard mints in 30 min", "hoard mints in 6 h",
           "honest mints in 3 h", "work per hoard mint / typical mint", "max required rise (bits)",
           "pace 0.5-6 h after (s)"]
    cf = [[K_, f"{burst_cost_locked(K_):,.1f}", f"{burst_cost_locked(K_, carry=True):,.1f}",
           f"{burst_cost_locked(K_, cool=24, carry=True):,.1f}",
           f"{sum(2 ** (math.ceil(2 * j / 8) / 2) for j in range(K_)) / K_:,.2f}"]
          for K_ in (2, 4, 8, 16, 32)]
    txt = ("### Q3 - hoard dump at t=24h, N=1000, mean of 3 seeds\n\n" + table(hdr, rows)
           + "\n\n### Q3b - closed form: average work per mint of a K-mint burst in consecutive blocks"
           " (1 = one normal mint)\n\n"
           + table(["K", "plan streak, timer restarts each mint", "plan streak, partial cooling kept",
                   "short streak (cool 24 s, partial kept)", "ASERT k=8 alone"], cf))
    write("q3_hoard", txt)


# --------------------------------------------------------------------- Q4
def q4():
    """Precomputing attacker: table at level Lt (huge per-solve speed-up there),
    raw hashrate 5% of the network, submits greedily with priority."""
    rows = []
    N = 1000
    for name, R, pol in (("locked", LOCKED, "ui"), ("ASERT k=8", ASERT8, "patient"),
                         ("ASERT k=8 + 1-block streak", ASERT8S, "patient")):
        rng = np.random.default_rng(601)
        pop0 = make_population(N, rng, **POLICY[pol])
        ctrl = simulate(R, pop0, 36, seed=6)
        L0 = int(round(np.median(ctrl.mint_level[ctrl.mint_t > 12 * 3600])))
        for d in (0, 2, 4, 8):
            Lt = L0 + d
            pop, att = add_miner(pop0, rate=0.05 * pop0.rate.sum(), priority=True, single_address=False,
                                 hold_cap=50, fixed_level=Lt, fixed_boost=1e4)
            res = simulate(R, pop, 36, seed=6)
            sel = res.mint_t > 12 * 3600
            share = float(np.mean(res.mint_miner[sel] == att))
            rows.append([name, L0, f"+{d}", f"{100*share:.0f}%", f"{100*(1-2**(-d/2)):.0f}%",
                         f1(pace_stats(res, 12 * 3600)["mean"]),
                         f1(np.mean(res.mint_req[sel])), sum(sel)])
    hdr = ["controller", "honest level L0", "table level - L0 (bits)", "attacker share of mints",
           "closed form 1-2^(-d/2)", "pace s", "mean required lvl", "mints"]
    write("q4_table_attacker", "### Q4 - precomputing attacker (5% raw hash, 10^4x speed-up at its "
          "table level), hours 12-36\n\n" + table(hdr, rows))


ALL = dict(q1=q1, q1b=q1b, q1c=q1c, q2=q2, q3=q3, q4=q4)

if __name__ == "__main__":
    which = sys.argv[1:] or ["all"]
    if which == ["all"]:
        which = list(ALL)
    for w in which:
        t0 = time.time()
        ALL[w]()
        print(f"[{w} done in {time.time()-t0:.0f}s]\n")
