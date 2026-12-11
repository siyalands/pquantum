"""
Validation of the difficulty controller as specified in docs/SPEC.md (section "Difficulty").

    python3 controller_validation.py            # everything (a few minutes, uses all cores)
    python3 controller_validation.py v1 v3 ...  # a subset: v1 v2 v3 v4 v5

Controller under test (SPEC):
    state L in 1/240 bit; +60 units (0.25 bit) per mint, -1 unit per second (0.25 bit per 60 s);
    at a mint: cur = max(effective floor, stored - elapsed); a lock of b bits is accepted
    iff b*240 >= cur (ceiling readout); stored = cur + 60.
    floor = START + 2*epoch; after 3600 s without a mint the floor itself decays at the same
    rate, by at most 2 bits, never below START ("ramp" relief).
    launch: stored = (START + INIT_OFFSET) bits at the opening time.

Calibration: one browser core solves a 54-bit lock in 10 s on average
(miner/BENCHMARK.md: 8.3 s extrapolated / 11.4 s measured on a loaded Apple M6 core,
13-16 s estimated for an older laptop core). The A5 runs used 10 s at 48 bits, so every
level in sim/results/q*.md is about 6 bits lower than here for the same hardware.

Writes results/v1_pace.md ... v5_floor.md.
"""
from __future__ import annotations

import math
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import numpy as np

import model
from model import (Injection, Rules, add_miner, equilibrium_level, fairness, make_population,
                   pace_stats, simulate, work)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "results")
CAL = (54, 10.0)
INIT_OFFSET = 24


def spec_rules(S=54, off=INIT_OFFSET, **kw):
    return Rules(start_bits=S, controller="asert", asert_kappa=8, net_streak=False, addr_streak=False,
                 asert_readout="ceil", relief="ramp", relief_grace=3600.0, relief_max=2.0,
                 asert_init_offset=off, **kw)


def write(name, text):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name + ".md"), "w") as f:
        f.write(text + "\n")
    print(text + "\n", flush=True)


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    for r in rows:
        out.append("| " + " | ".join(str(x) for x in r) + " |")
    return "\n".join(out)


def f1(x):
    return "-" if x != x else f"{x:.1f}"


def f2(x):
    return "-" if x != x else f"{x:.2f}"


def jitter(levels):
    lv = np.asarray(levels, dtype=float)
    if len(lv) < 80:
        return float("nan")
    med = np.array([np.median(lv[max(0, i - 30):i + 30]) for i in range(len(lv))])
    return float(np.std(lv - med))


# ------------------------------------------------------------------ V1
def _v1(args):
    S, N, seed, hours, t0h = args
    model.set_calibration(*CAL)
    rng = np.random.default_rng(1000 + seed)
    pop = make_population(N, rng, mode=0, margin=0, hold_cap=8)
    res = simulate(spec_rules(S), pop, hours, seed=seed)
    t0 = t0h * 3600
    sel = res.mint_t > t0
    d = np.diff(res.mint_t[sel]) if sel.sum() > 3 else np.array([float("nan")])
    fr = fairness(res)
    floor_end = S + 2 * (int(res.mint_epoch[-1]) if len(res.mint_epoch) else 0)
    return dict(
        S=S, N=N, cores=float(pop.rate.sum()), eq=equilibrium_level(pop.rate.sum()),
        pace=(res.mint_t[-1] - t0) / max(sel.sum(), 1) if sel.any() else float("nan"),
        cv=float(np.std(d) / np.mean(d)), p10=float(np.percentile(d, 10)), p50=float(np.median(d)),
        p90=float(np.percentile(d, 90)), long=float(np.mean(d > 300) * 100),
        lvl=float(np.mean(res.mint_level[sel])) if sel.any() else float("nan"),
        jit=jitter(res.mint_level[sel]),
        excess=100 * res.work_excess / max(res.work_minted, 1e-9),
        dead=100 * res.work_dead / res.work_total,
        atfloor=float(np.mean(res.mint_level[sel] <= S + 2 * res.mint_epoch[sel]) * 100) if sel.any() else float("nan"),
        floor_end=floor_end, minted=len(res.mint_t),
        top=fr["top_mint"] / fr["top_hash"], bot=fr["bot_mint"] / max(fr["bot_hash"], 1e-12))


def v1(ex):
    jobs = []
    for S in (48, 54, 60):
        for N in (10, 100, 1000, 10000):
            hours = 72 if N < 10000 else 60
            for seed in (1, 2):
                jobs.append((S, N, seed, hours, 12))
    out = list(ex.map(_v1, jobs))
    rows = []
    for S in (48, 54, 60):
        for N in (10, 100, 1000, 10000):
            ds = [o for o in out if o["S"] == S and o["N"] == N]
            m = {k: float(np.nanmean([d[k] for d in ds])) for k in ds[0]}
            rows.append([S, N, f"{m['cores']:.0f}", f1(m["eq"]), f1(m["pace"]), f2(m["cv"]),
                         f"{m['p10']:.0f} / {m['p50']:.0f} / {m['p90']:.0f}", f"{m['long']:.1f}%",
                         f1(m["lvl"]), f2(m["jit"]), f"{m['excess']:.0f}%", f"{m['dead']:.1f}%",
                         f"{m['atfloor']:.0f}%", int(m["floor_end"]), int(m["minted"]),
                         f2(m["top"]), f2(m["bot"])])
    hdr = ["START", "miners", "cores", "eq level", "pace s", "CV", "interval p10 / p50 / p90 s",
           "intervals > 5 min", "mean minted level", "level jitter (bits)", "overshoot", "dead work",
           "mints at floor", "floor at end", "mints", "top1% mint/hash", "bottom50% mint/hash"]
    write("v1_pace", "### V1 - SPEC controller, steady state (after hour 12; 72 h runs, 60 h for 10 000 miners; "
          "mean of 2 seeds)\n\nCalibration 10 s per core at 54 bits. Launch level START + "
          f"{INIT_OFFSET}.\n\n" + table(hdr, rows))


# ------------------------------------------------------------------ V2
def _v2(args):
    N, off, seed = args
    model.set_calibration(*CAL)
    S = 54
    lead = 6 * 3600.0
    rng = np.random.default_rng(2000 + seed)
    pop = make_population(N, rng, mode=0, margin=0, hold_cap=8)
    res = simulate(spec_rules(S, off, open_at=lead, reach_sec=3600.0), pop, 6 + 12, seed=seed)
    t = res.mint_t - lead
    eq = equilibrium_level(pop.rate.sum())

    def cnt(a, b):
        return int(((t > a) & (t <= b)).sum())

    def lv(a, b):
        s = (t > a) & (t <= b)
        return float(np.mean(res.mint_level[s])) if s.any() else float("nan")

    d = np.diff(t)
    run = 0
    best = 0
    for x in d[: max(0, cnt(0, 3600) - 1)]:
        run = run + 1 if x <= 12.5 else 0
        best = max(best, run)
    return dict(N=N, off=off, eq=eq, first=float(t[0]) / 60 if len(t) else float("nan"),
                first_lvl=float(res.mint_level[0]) if len(t) else float("nan"),
                h1=cnt(0, 3600), h13=cnt(3600, 3 * 3600) / 2.0, h36=cnt(3 * 3600, 6 * 3600) / 3.0,
                h612=cnt(6 * 3600, 12 * 3600) / 6.0,
                l1=lv(0, 3600), l13=lv(3600, 3 * 3600), l612=lv(6 * 3600, 12 * 3600), streak=best + 1 if best else 1,
                cheap=int((res.mint_level[t <= 6 * 3600] < eq - 6).sum()))


def v2(ex):
    jobs = [(N, off, seed) for N in (10, 100, 1000, 10000) for off in (0, 8, 16, 24, 32) for seed in (1, 2)]
    out = list(ex.map(_v2, jobs))
    rows = []
    for N in (10, 100, 1000, 10000):
        for off in (0, 8, 16, 24, 32):
            ds = [o for o in out if o["N"] == N and o["off"] == off]
            m = {k: float(np.nanmean([d[k] for d in ds])) for k in ds[0]}
            rows.append([N, f"+{off}", f1(m["eq"]), f1(m["first"]), f1(m["first_lvl"]), f1(m["h1"]),
                         f1(m["h13"]), f1(m["h36"]), f1(m["h612"]), f1(m["l1"]), f1(m["l13"]), f1(m["l612"]),
                         f1(m["streak"]), f1(m["cheap"])])
    hdr = ["miners", "launch level - START", "eq level", "first mint (min after opening)", "level of first mint",
           "mints hour 0-1", "mints/h hours 1-3", "mints/h hours 3-6", "mints/h hours 6-12",
           "mean level h 0-1", "h 1-3", "h 6-12", "longest run of consecutive blocks (h 0-1)",
           "mints more than 6 bits under eq (first 6 h)"]
    write("v2_launch", "### V2 - launch, START 54, miners pre-solve for 6 h before minting opens "
          "(each aims at the level it solves in 1 h, never above the launch level, and keeps every solution); "
          "60 mints/h is the target; mean of 2 seeds\n\n" + table(hdr, rows))


# ------------------------------------------------------------------ V3
def burst_cost(K, readout="ceil", phase=0.0):
    """Closed form. A burst of K mints in consecutive 12 s blocks, starting when the real-valued
    level is (integer + phase). Cost per mint relative to a mint at the level required at the start."""
    lv = phase
    need0 = math.ceil(lv - 1e-9) if readout == "ceil" else round(lv)
    tot = 0.0
    for j in range(K):
        need = math.ceil(lv - 1e-9) if readout == "ceil" else round(lv)
        tot += 2.0 ** ((need - need0) / 2.0)
        lv += 0.25 - 12.0 / 240.0
    return tot / K, math.ceil(lv - 1e-9) - need0


def _v3(args):
    N, variant, seed = args
    model.set_calibration(*CAL)
    K = 32
    T = 24 * 3600
    R = spec_rules(54)
    rng = np.random.default_rng(3000 + seed)
    pop = make_population(N, rng, mode=0, margin=0, hold_cap=8)
    pop, att = add_miner(pop, rate=0.0, priority=True, single_address=False, hold_cap=0)
    pre = simulate(R, pop, 24, seed=seed)
    last = pre.mint_t > T - 3600
    L = int(round(np.median(pre.mint_level[last])))
    if variant == "control":
        levels = []
    elif variant == "flat":
        levels = [L] * K
    else:
        levels = [L + int(math.ceil(0.2 * j)) for j in range(K + 8)]
    inj = [Injection(T, att, levels)] if levels else []
    res = simulate(R, pop, 32, seed=seed, injections=inj)
    am = res.mint_miner == att
    after = res.mint_t > T
    used = res.mint_level[am]
    win = after & (res.mint_t <= T + 3 * 3600)
    Lreq = float(np.median(pre.mint_req[last]))
    return dict(N=N, variant=variant, nsol=len(levels),
                b10=int((am & (res.mint_t <= T + 600)).sum()), b30=int((am & (res.mint_t <= T + 1800)).sum()),
                tot=int(am.sum()), honest3=int(((~am) & win).sum()),
                cost=float(work(used).sum() / (len(used) * work(L))) if len(used) else float("nan"),
                rise=float(res.mint_req[win].max()) - Lreq if win.any() else 0.0,
                p1=pace_stats(res, T + 1800, T + 2 * 3600)["mean"], p2=pace_stats(res, T + 2 * 3600, T + 8 * 3600)["mean"])


def v3(ex):
    jobs = [(N, v, seed) for N in (100, 1000, 10000) for v in ("control", "flat", "staircase") for seed in (1, 2, 3)]
    out = list(ex.map(_v3, jobs))
    rows = []
    for N in (100, 1000, 10000):
        for v in ("control", "flat", "staircase"):
            ds = [o for o in out if o["N"] == N and o["variant"] == v]
            m = {k: float(np.nanmean([d[k] for d in ds])) for k in ds[0] if k != "variant"}
            rows.append([N, v, int(m["nsol"]), f1(m["b10"]), f1(m["b30"]), f1(m["tot"]), f1(m["honest3"]),
                         f2(m["cost"]), f1(m["rise"]), f1(m["p1"]), f1(m["p2"])])
    hdr = ["miners", "hoard", "solutions", "hoard mints in 10 min", "in 30 min", "in 8 h", "honest mints in 3 h",
           "work per hoard mint / typical mint", "max rise of required level (bits)", "pace 0.5-2 h after (s)",
           "pace 2-8 h after (s)"]
    cf = []
    for K in (2, 4, 8, 16, 32, 64, 128):
        worst = max(burst_cost(K, phase=ph)[0] for ph in (0.0, 0.25, 0.5, 0.75))
        best = min(burst_cost(K, phase=ph)[0] for ph in (0.0, 0.25, 0.5, 0.75))
        cf.append([K, f"{best:.2f} - {worst:.2f}", burst_cost(K, phase=0.0)[1], f"{K * 12 / 60:.1f}"])
    txt = ("### V3 - hoard handed in at t = 24 h (attacker wins every block tie), START 54, mean of 3 seeds\n\n"
           "flat = 32 solutions at the typical level; staircase = 40 solutions, one per 0.2 bit step "
           "(the cheapest set that can land in consecutive blocks).\n\n" + table(hdr, rows)
           + "\n\n### V3b - closed form: K mints in K consecutive blocks\n\n"
           + table(["K", "work per mint / normal mint", "required level at the end (bits above start)", "duration (min)"], cf))
    write("v3_hoard", txt)


# ------------------------------------------------------------------ V4
def _v4(args):
    name, mult, N, seed = args
    model.set_calibration(*CAL)
    rng = np.random.default_rng(4000 + seed)
    pop = make_population(N, rng, mode=0, margin=0, hold_cap=8)
    sched = (lambda t: mult if t > 86400 else 1.0)
    res = simulate(spec_rules(54), pop, 48, seed=seed, rate_schedule=sched)
    cells = {}
    for h0, h1 in ((20, 24), (24, 25), (25, 27), (27, 30), (30, 36), (36, 48)):
        cells[f"{h0}-{h1}"] = pace_stats(res, h0 * 3600, h1 * 3600)["mean"]
    return dict(name=name, N=N, **cells)


def v4(ex):
    jobs = [(nm, mu, N, seed) for nm, mu in (("hashrate drops to 10 %", 0.1), ("hashrate drops to 1 %", 0.01),
                                              ("hashrate x10", 10.0)) for N in (100, 1000) for seed in (1, 2)]
    out = list(ex.map(_v4, jobs))
    rows = []
    for nm in ("hashrate drops to 10 %", "hashrate drops to 1 %", "hashrate x10"):
        for N in (100, 1000):
            ds = [o for o in out if o["name"] == nm and o["N"] == N]
            keys = [k for k in ds[0] if k not in ("name", "N")]
            rows.append([nm, N] + [f1(float(np.nanmean([d[k] for d in ds]))) for k in keys])
    hdr = ["shock at 24 h", "miners", "pace 20-24 h", "24-25 h", "25-27 h", "27-30 h", "30-36 h", "36-48 h"]
    write("v4_shocks", "### V4 - hashrate shocks, START 54, mean interval in seconds (2 seeds)\n\n" + table(hdr, rows))


# ------------------------------------------------------------------ V5
def _v5(args):
    S, N, relief, seed = args
    model.set_calibration(*CAL)
    rng = np.random.default_rng(5000 + seed)
    pop = make_population(N, rng, mode=0, margin=0, hold_cap=8)
    R = spec_rules(S)
    R.relief = relief
    res = simulate(R, pop, 24 * 14, seed=seed)
    out = dict(S=S, N=N, relief=relief, eq=equilibrium_level(pop.rate.sum()), minted=len(res.mint_t),
               epoch=int(res.mint_epoch[-1]), dead=100 * res.work_dead / res.work_total)
    for d0, d1 in ((0, 2), (2, 5), (5, 9), (9, 14)):
        out[f"p{d0}-{d1}"] = pace_stats(res, d0 * 86400, d1 * 86400)["mean"]
    sel = res.mint_t > 9 * 86400
    out["below"] = float(np.mean(res.mint_level[sel] < S + 2 * res.mint_epoch[sel]) * 100) if sel.any() else float("nan")
    return out


def v5(ex):
    jobs = [(S, N, rl, seed) for S in (48, 54, 60) for N in (10, 100) for rl in ("ramp", "none") for seed in (1, 2)]
    out = list(ex.map(_v5, jobs))
    rows = []
    for S in (48, 54, 60):
        for N in (10, 100):
            for rl in ("ramp", "none"):
                ds = [o for o in out if o["S"] == S and o["N"] == N and o["relief"] == rl]
                keys = [k for k in ds[0] if k != "relief"]
                m = {k: float(np.nanmean([d[k] for d in ds])) for k in keys}
                rows.append([S, N, rl, f1(m["eq"]), int(m["minted"]), int(m["epoch"]), S + 2 * int(m["epoch"]),
                             f1(m["p0-2"]), f1(m["p2-5"]), f1(m["p5-9"]), f1(m["p9-14"]),
                             f"{m['below']:.0f}%", f"{m['dead']:.1f}%"])
    hdr = ["START", "miners", "idle relief", "eq level", "mints in 14 d", "epoch reached", "floor there",
           "pace days 0-2 (s)", "days 2-5", "days 5-9", "days 9-14", "mints below the floor (days 9-14)", "dead work"]
    write("v5_floor", "### V5 - small networks running into the epoch floor, 14 days, mean of 2 seeds\n\n"
          "ramp = SPEC relief (floor decays after 3600 s idle, at most 2 bits); none = hard floor.\n\n" + table(hdr, rows))


ALL = dict(v1=v1, v2=v2, v3=v3, v4=v4, v5=v5)

if __name__ == "__main__":
    which = sys.argv[1:] or list(ALL)
    with ProcessPoolExecutor(max_workers=max(1, (os.cpu_count() or 2) - 2)) as ex:
        for w in which:
            t0 = time.time()
            ALL[w](ex)
            print(f"[{w} done in {time.time() - t0:.0f}s]\n", flush=True)
