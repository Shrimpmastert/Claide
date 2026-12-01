"""Auto-balance config.py toward the TARGETS below in one command.

    python3 autotune.py                 # tune, print before/after, change nothing
    python3 autotune.py --write         # same, then write the new values into config.py
    python3 autotune.py --report        # just measure the current config
    python3 autotune.py --stages free,base      # run only some stages
    python3 autotune.py --sims 0.5      # scale every sample size (faster, noisier)

How it works
- Every measurement uses common random numbers: chunk k of mode m is always
  seeded "autotune-m-k", so two candidate configs see the same boards and the
  difference between them is mostly signal, not noise. Chunks run on a
  4-process pool.
- A handful of named KNOBS (scale factors / weights / integer multipliers /
  mode costs) map onto concrete config.py values (see `concrete()`). Knob value
  1.0 for a scale means "as config.py is now", so the tool can be re-run.
- Stages, in order (free digs first because base modes contain the bonus value):
    free     fg_coins     -> bonus-buy raw RTP = TARGET_RTP (cost fixed)
             super_start / super_per grid + super cost (nice number, 4-5x bonus)
    base     base_map (analytic trigger rate), base_bronze -> hit rate,
             base_upper -> raw RTP
    ante     ante_map (analytic, trigger x ANTE_RATIO of base), ante_goblin -> RTP
    feature  feature cost -> nice number giving TARGET_RTP
- Spin-mode RTP is measured with a low-noise estimator:
  E[base spin win] (simulated) + sum over trigger types of
  P(trigger, exact from surface weights) * E[free-dig win | spins, super]
  (simulated directly with game.free_digs). The plain simulated RTP is shown
  in the before/after table as a check.
- --write rewrites only the numbers of the changed values in config.py, so
  comments and layout stay as they are. Run `python3 run.py` afterwards.
"""
import argparse
import copy
import math
import random
import re
import sys
import time
from multiprocessing import Pool

import config as C
import game

# --------------------------------------------------------------------------
# Targets (single place to change the balance goals)
# --------------------------------------------------------------------------
TARGETS = {
    "rtp": C.TARGET_RTP,          # every mode's raw RTP aims here
    "rtp_tol": 0.015,             # acceptable |raw - target| (run.py tilts the rest)
    # Every coin is worth >= 1x the bet (no sub-bet "small wins" like the old
    # sub-1x treasures), so a base hit costs much more RTP than before and
    # the hit rate has to sit lower to keep RTP at target.
    "base_hit": 0.28,             # aim; acceptable 0.20-0.40
    "base_hit_range": (0.20, 0.40),
    "base_trigger": 1 / 550,      # base bonus chance; acceptable 1/400..1/700
    "ante_ratio": 2.0,            # ante triggers this many times more often than base
    "super_cost_ratio": (4.0, 5.0),   # super cost / bonus cost
    "super_cost_range": (350, 500),
    "super_cost_step": 10,
    "feature_cost_range": (12, 25),
    "super_grid": {"start": range(4, 13), "per": range(1, 5)},
}

# Sample sizes (rounds) per evaluation; scaled by --sims.
SIMS = {"spin": 200_000, "feature": 60_000, "bonus": 40_000, "super": 100_000,
        "free": 20_000, "grid": 10_000}
CHUNK = 5000
WORKERS = 4

# Knobs scale symbol weights by coin tier (config.COIN_TIER_OF), never by
# symbol name, so adding/renaming coins needs no change here. Mystery Ore is
# grouped with the upper tiers (it can reveal silver/gold).
BRONZE = {s for s, t in C.COIN_TIER_OF.items() if t == "bronze"}
UPPER = (set(C.COIN_VALUES) - BRONZE) | {C.MYSTERY}
COINS = BRONZE | UPPER
SNAP = {k: copy.deepcopy(getattr(C, k)) for k in
        ("SYMBOL_WEIGHTS", "SURFACE_WEIGHTS", "SUPER_START_MULT", "SUPER_MULT_PER_MERGE", "BET_MODES")}


# --------------------------------------------------------------------------
# Knobs -> concrete config values
# --------------------------------------------------------------------------
def initial_knobs():
    sw = SNAP["SURFACE_WEIGHTS"]
    bm = SNAP["BET_MODES"]
    return {
        "fg_coins": 1.0,          # x freegame coin + mystery weights (all zones)
        "base_bronze": 1.0,       # x basegame bronze coin weights (all zones)
        "base_upper": 1.0,        # x basegame silver/gold coin + mystery weights
        "base_map": sw["basegame"]["map"],
        "ante_map": sw["ante"]["map"],
        "ante_goblin": sw["ante"]["goblin"],
        "super_start": SNAP["SUPER_START_MULT"],
        "super_per": SNAP["SUPER_MULT_PER_MERGE"],
        "cost_feature": bm["feature"]["cost"],
        "cost_super": bm["super"]["cost"],
    }


def r1(x, nd=1):
    x = round(x, nd)
    return int(x) if x == int(x) else x


def r2(x):
    """Weights: 3 significant figures (rare coins have weights << 0.01)."""
    x = float(f"{x:.3g}")
    return int(x) if x == int(x) and x >= 1 else x


def concrete(k):
    """Knob values -> {config path tuple: value}. Single source of truth for
    both simulation (apply) and --write."""
    out = {}
    sym = SNAP["SYMBOL_WEIGHTS"]
    for zone, w in sym["freegame"].items():
        for s, v in w.items():
            if s in COINS:
                out[("SYMBOL_WEIGHTS", "freegame", zone, s)] = r2(v * k["fg_coins"])
    for zone, w in sym["basegame"].items():
        for s, v in w.items():
            if s in COINS:
                scale = k["base_bronze"] if s in BRONZE else k["base_upper"]
                out[("SYMBOL_WEIGHTS", "basegame", zone, s)] = r2(max(1e-5, v * scale))
    sw = SNAP["SURFACE_WEIGHTS"]
    for key, gob, mp in (("basegame", sw["basegame"]["goblin"], k["base_map"]),
                         ("ante", k["ante_goblin"], k["ante_map"])):
        total = sum(sw[key].values())
        gob, mp = r1(gob), r1(mp)
        empty = r1(total - gob - mp)
        if empty < 0:
            raise ValueError(f"{key}: goblin+map weights exceed {total}")
        out[("SURFACE_WEIGHTS", key, "goblin")] = gob
        out[("SURFACE_WEIGHTS", key, "map")] = mp
        out[("SURFACE_WEIGHTS", key, "empty")] = empty
    out[("SUPER_START_MULT",)] = int(k["super_start"])
    out[("SUPER_MULT_PER_MERGE",)] = int(k["super_per"])
    out[("BET_MODES", "feature", "cost")] = float(k["cost_feature"])
    out[("BET_MODES", "super", "cost")] = float(k["cost_super"])
    return out


def apply(k):
    """Reset the patched config attributes to the snapshot, then set knob values."""
    for name, v in SNAP.items():
        setattr(C, name, copy.deepcopy(v))
    for path, v in concrete(k).items():
        if len(path) == 1:
            setattr(C, path[0], v)
        else:
            d = getattr(C, path[0])
            for p in path[1:-1]:
                d = d[p]
            d[path[-1]] = v


# --------------------------------------------------------------------------
# Simulation (worker side)
# --------------------------------------------------------------------------
def work(job):
    kind, knobs, a, b, start, count = job
    apply(knobs)
    cap = game.cents(C.WIN_CAP)
    if kind == "free":                     # a = spins, b = super start
        rng = random.Random(f"autotune-free-{a}-{b}-{start}")
        s = 0
        for _ in range(count):
            w, _ = game.free_digs(rng, [], a, [1, 2, 3], b, 0, cap)
            s += min(w, cap)
        return {"n": count, "free": s / 100}
    mode = a
    rng = random.Random(f"autotune-{mode}-{start}")
    r = {"n": count, "pay": 0.0, "base": 0.0, "hit": 0, "fs": 0, "super": 0, "max": 0.0, "capped": 0}
    for i in range(count):
        book = game.play_round(rng, start + i, mode)
        p = book["payoutMultiplier"] / 100
        r["pay"] += p
        r["base"] += book["baseGameWins"]
        r["hit"] += p > 0
        r["fs"] += "freegame" in book["criteria"] or book["criteria"] == "wincap" and book["freeGameWins"] > 0
        r["super"] += book["criteria"] == "superfreegame"
        r["max"] = max(r["max"], p)
        r["capped"] += book["criteria"] == "wincap"
    return r


POOL = None


def run_jobs(kind, knobs, a, b, n):
    jobs = [(kind, knobs, a, b, s, min(CHUNK, n - s)) for s in range(0, n, CHUNK)]
    parts = POOL.map(work, jobs)
    tot = {}
    for p in parts:
        for key, v in p.items():
            tot[key] = max(tot.get(key, 0), v) if key == "max" else tot.get(key, 0) + v
    return tot


def sim_mode(knobs, mode, n):
    r = run_jobs("mode", knobs, mode, None, n)
    n = r["n"]
    cost = concrete(knobs).get(("BET_MODES", mode, "cost"), SNAP["BET_MODES"][mode]["cost"])
    return {"n": n, "cost": cost, "avg": r["pay"] / n, "rtp": r["pay"] / n / cost,
            "base_avg": r["base"] / n, "hit": r["hit"] / n, "fs": r["fs"] / n,
            "super_share": r["super"] / max(r["fs"], 1), "max": r["max"], "capped": r["capped"]}


def free_values(knobs, n):
    """E[free-dig win] for each (spins, super start)."""
    return {(fs, sup): run_jobs("free", knobs, fs, sup, n)["free"] / n
            for fs in sorted(set(C.FREE_SPINS_FOR_MAPS.values())) for sup in (False, True)}


# --------------------------------------------------------------------------
# Exact trigger probabilities from the surface weights
# --------------------------------------------------------------------------
def map_prob(knobs, surface_key):
    cc = concrete(knobs)
    w = {s: cc.get(("SURFACE_WEIGHTS", surface_key, s), v)
         for s, v in SNAP["SURFACE_WEIGHTS"][surface_key].items()}
    return w["map"] / sum(w.values())


def map_count_dist(p, forced):
    """P(number of maps) with `forced` maps placed and the other helpers rolling p."""
    free = C.TUNNELS - 1 - forced
    return {forced + j: math.comb(free, j) * p ** j * (1 - p) ** (free - j) for j in range(free + 1)}


def trigger_terms(p, forced):
    """[(prob, spins, super_start)] for every trigger outcome."""
    terms = []
    for nmaps, pr in map_count_dist(p, forced).items():
        if nmaps < 3:
            continue
        spins = C.FREE_SPINS_FOR_MAPS[min(nmaps, max(C.FREE_SPINS_FOR_MAPS))]
        g = 1 - (1 - C.GOLDEN_MAP_CHANCE) ** nmaps
        terms += [(pr * (1 - g), spins, False), (pr * g, spins, True)]
    return terms


def trigger_rate(p, forced=0):
    return sum(t[0] for t in trigger_terms(p, forced))


def spin_rtp(knobs, mode, fv, n):
    """Low-noise RTP of a paid-spin mode (see module docstring)."""
    spec = SNAP["BET_MODES"][mode]
    s = sim_mode(knobs, mode, n)
    p = map_prob(knobs, spec["surface"])
    efree = sum(pr * fv[(fs, sup)] for pr, fs, sup in trigger_terms(p, spec.get("forced_maps", 0)))
    s["rtp_cv"] = (s["base_avg"] + efree) / s["cost"]
    s["trigger_exact"] = trigger_rate(p, spec.get("forced_maps", 0))
    return s


# --------------------------------------------------------------------------
# Search helpers
# --------------------------------------------------------------------------
def solve(name, f, knobs, target, tol, direction=+1, lo=0.05, hi=20.0, max_iter=14):
    """Find knobs[name] so f(knobs) ~= target. f must be monotone in the knob
    (direction=+1 increasing). Bracket multiplicatively, then Illinois
    regula falsi in log space."""
    def g(x):
        kk = dict(knobs, **{name: x})
        v = f(kk)
        print(f"    {name}={x:.4g} -> {v:.4f} (target {target:.4f})", flush=True)
        return v - target

    x0 = knobs[name]
    g0 = g(x0)
    if abs(g0) <= tol:
        return x0
    step = 1.4 if (g0 < 0) == (direction > 0) else 1 / 1.4
    x1 = x0
    for _ in range(12):
        x1 = min(hi, max(lo, x1 * step))
        g1 = g(x1)
        if abs(g1) <= tol:
            knobs[name] = x1
            return x1
        if (g1 > 0) != (g0 > 0):
            break
        x0, g0 = x1, g1
        if x1 in (lo, hi):
            print(f"  ! {name} hit its bound {x1}; target not reachable", flush=True)
            knobs[name] = x1
            return x1
    a, fa, b, fb, side = math.log(x0), g0, math.log(x1), g1, 0
    best = (abs(g1), x1)
    for _ in range(max_iter):
        c = (a * fb - b * fa) / (fb - fa)
        fc = g(math.exp(c))
        best = min(best, (abs(fc), math.exp(c)))
        if abs(fc) <= tol:
            break
        if (fc > 0) == (fb > 0):
            b, fb = c, fc
            if side == -1:
                fa /= 2
            side = -1
        else:
            a, fa = c, fc
            if side == 1:
                fb /= 2
            side = 1
        if abs(b - a) < 1e-3:   # knob within 0.1%: rounding makes f a step function
            break
    knobs[name] = best[1]
    return best[1]


def solve_analytic(f, target, lo, hi):
    """Bisection on a deterministic increasing function."""
    for _ in range(60):
        mid = (lo + hi) / 2
        if f(mid) < target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def nice_cost(avg, lo, hi, step):
    """Cost on the `step` grid in [lo, hi] closest to giving TARGET_RTP."""
    ideal = avg / TARGETS["rtp"]
    c = min(max(round(ideal / step) * step, lo), hi)
    return float(c)


# --------------------------------------------------------------------------
# Stages
# --------------------------------------------------------------------------
def n_of(kind, scale):
    return max(CHUNK, int(SIMS[kind] * scale) // CHUNK * CHUNK)


def stage_free(k, sc):
    print("\n== free digs: bonus buy, then super multipliers/cost ==", flush=True)
    t = TARGETS["rtp"]
    bonus_rtp = lambda kk: sim_mode(kk, "bonus", n_of("bonus", sc))["rtp"]
    bcost = SNAP["BET_MODES"]["bonus"]["cost"]
    lo = max(TARGETS["super_cost_range"][0], TARGETS["super_cost_ratio"][0] * bcost)
    hi = min(TARGETS["super_cost_range"][1], TARGETS["super_cost_ratio"][1] * bcost)
    step = TARGETS["super_cost_step"]
    # The bonus buy contains golden-map upgrades to Super, so it depends on the
    # super multipliers: alternate until the chosen multipliers stop changing.
    for _ in range(4):
        solve("fg_coins", bonus_rtp, k, t, 0.003)
        print("== free digs: super buy (multiplier grid + cost) ==", flush=True)
        best = None
        for st in TARGETS["super_grid"]["start"]:
            for per in TARGETS["super_grid"]["per"]:
                kk = dict(k, super_start=st, super_per=per)
                avg = sim_mode(kk, "super", n_of("grid", sc))["avg"]
                cost = nice_cost(avg, lo, hi, step)
                err = abs(avg / cost - t)
                # prefer accurate fits, then round costs, then the middle of the range
                score = (round(err / 0.004), cost % 50 != 0, abs(cost - (lo + hi) / 2))
                print(f"    start={st} per={per}: avg {avg:7.1f}x -> cost {cost:.0f} rtp {avg/cost:.3f}", flush=True)
                if best is None or score < best[0]:
                    best = (score, st, per)
        if (best[1], best[2]) == (k["super_start"], k["super_per"]):
            break
        k["super_start"], k["super_per"] = best[1], best[2]
        print(f"  super multipliers -> start x{best[1]} +{best[2]}/merge; re-fitting bonus", flush=True)
    s = sim_mode(k, "super", n_of("super", sc))   # final cost on the bigger sample
    k["cost_super"] = nice_cost(s["avg"], lo, hi, step)
    print(f"  super: start x{k['super_start']} +{k['super_per']}/merge, avg {s['avg']:.1f}x, "
          f"cost {k['cost_super']:.0f} -> rtp {s['avg']/k['cost_super']:.4f}", flush=True)


def stage_base(k, sc, fv):
    print("\n== base ==", flush=True)
    tot = sum(SNAP["SURFACE_WEIGHTS"]["basegame"].values())
    k["base_map"] = r1(solve_analytic(lambda m: trigger_rate(m / tot), TARGETS["base_trigger"], 0, tot / 2))
    print(f"  base_map={k['base_map']} -> trigger 1/{1/trigger_rate(map_prob(k, 'basegame')):.0f}", flush=True)
    n = n_of("spin", sc)
    for _ in range(2):
        solve("base_bronze", lambda kk: sim_mode(kk, "base", n)["hit"], k, TARGETS["base_hit"], 0.005)
        solve("base_upper", lambda kk: spin_rtp(kk, "base", fv, n)["rtp_cv"], k, TARGETS["rtp"], 0.002)


def stage_ante(k, sc, fv):
    print("\n== ante ==", flush=True)
    tot = sum(SNAP["SURFACE_WEIGHTS"]["ante"].values())
    want = TARGETS["ante_ratio"] * trigger_rate(map_prob(k, "basegame"))
    k["ante_map"] = r1(solve_analytic(lambda m: trigger_rate(m / tot), want, 0, tot / 2))
    print(f"  ante_map={k['ante_map']} -> trigger 1/{1/trigger_rate(map_prob(k, 'ante')):.0f}", flush=True)
    n = n_of("spin", sc)
    solve("ante_goblin", lambda kk: spin_rtp(kk, "ante", fv, n)["rtp_cv"], k, TARGETS["rtp"], 0.002,
          lo=1, hi=tot - k["ante_map"])
    k["ante_goblin"] = r1(k["ante_goblin"])


def stage_feature(k, sc, fv):
    print("\n== feature ==", flush=True)
    s = spin_rtp(k, "feature", fv, n_of("feature", sc))
    avg = s["rtp_cv"] * s["cost"]
    lo, hi = TARGETS["feature_cost_range"]
    c = nice_cost(avg, lo, hi, 1)
    if abs(avg / c - TARGETS["rtp"]) > 0.01:
        c = nice_cost(avg, lo, hi, 0.5)
    k["cost_feature"] = c
    print(f"  feature avg {avg:.2f}x -> cost {c} rtp {avg/c:.4f}", flush=True)


# --------------------------------------------------------------------------
# Reporting / writing
# --------------------------------------------------------------------------
def measure(k, sc):
    fv = free_values(k, n_of("free", sc))
    rows = {}
    for mode, spec in SNAP["BET_MODES"].items():
        if spec["kind"] == "spin":
            rows[mode] = spin_rtp(k, mode, fv, n_of("feature" if mode == "feature" else "spin", sc))
        else:
            rows[mode] = sim_mode(k, mode, n_of(mode, sc))
    return rows


def table(title, rows):
    print(f"\n{title}")
    print(f"  {'mode':8s} {'cost':>6s} {'rawRTP':>7s} {'cvRTP':>7s} {'avg x':>8s} {'hit':>6s} "
          f"{'bonus 1/N':>9s} {'super%':>6s} {'max x':>7s} {'capped':>6s}")
    for m, s in rows.items():
        cv = f"{s['rtp_cv']:.4f}" if "rtp_cv" in s else "   -   "
        fs = f"1/{1/s['fs']:.0f}" if 0 < s["fs"] < 1 else ("always" if s["fs"] >= 1 else "-")
        print(f"  {m:8s} {s['cost']:6.4g} {s['rtp']:7.4f} {cv:>7s} {s['avg']:8.2f} {s['hit']:6.3f} "
              f"{fs:>9s} {s['super_share']:6.3f} {s['max']:7.0f} {s['capped']:6d}")


def check(rows):
    t, tol = TARGETS["rtp"], TARGETS["rtp_tol"]
    notes = []
    for m, s in rows.items():
        r = s.get("rtp_cv", s["rtp"])
        if abs(r - t) > tol:
            notes.append(f"{m}: RTP {r:.4f} outside {t}+-{tol}")
    lo, hi = TARGETS["base_hit_range"]
    if not lo <= rows["base"]["hit"] <= hi:
        notes.append(f"base hit {rows['base']['hit']:.3f} outside {lo}-{hi}")
    ratio = rows["super"]["cost"] / rows["bonus"]["cost"]
    if not TARGETS["super_cost_ratio"][0] <= ratio <= TARGETS["super_cost_ratio"][1]:
        notes.append(f"super/bonus cost ratio {ratio:.2f}")
    if rows["super"]["capped"] == 0:
        notes.append("win cap never reached in the super sample")
    return notes


def fmt(v):
    if isinstance(v, float):
        s = repr(v)
        return f"{v:.10f}".rstrip("0") if "e" in s else s   # no exponent notation
    return str(v)


def write_config(changes, path="config.py"):
    lines = open(path).read().split("\n")
    for keys, val in changes.items():
        top = next(i for i, l in enumerate(lines) if re.match(rf"{keys[0]}\s*=", l))
        if len(keys) == 1:
            lines[top] = re.sub(rf"^({keys[0]}\s*=\s*)[-\d._]+", lambda m: m.group(1) + fmt(val), lines[top])
            continue
        end = next((i for i in range(top + 1, len(lines)) if lines[i].startswith("}")), len(lines))
        i = top
        for key in keys[1:-1]:
            i = next(j for j in range(i, end) if re.match(rf'\s*"{key}"\s*:', lines[j]))
            # narrow [i, end) to this dict's lines (dicts may span several lines)
            depth, j = 0, i
            for j in range(i, end):
                depth += lines[j].count("{") - lines[j].count("}")
                if depth <= 0:
                    break
            end = j + 1
        leaf = rf'("{keys[-1]}"\s*:\s*)[-\d._]+'
        for i in range(i, end):
            new, n = re.subn(leaf, lambda m: m.group(1) + fmt(val), lines[i], count=1)
            if n == 1:
                lines[i] = new
                break
        else:
            sys.exit(f"could not find {keys} in {path}")
    # Safety: the new file must equal the old one with exactly `changes` applied.
    text = "\n".join(lines)
    before, after = {}, {}
    exec(open(path).read(), before)
    exec(text, after)
    for keys, val in changes.items():
        d = before
        for p in keys[:-1]:
            d = d[p]
        d[keys[-1]] = val
    bad = [n for n in before if n.isupper() and before[n] != after.get(n)]
    if bad:
        sys.exit(f"refusing to write {path}: unexpected change in {bad}")
    open(path, "w").write(text)


def main():
    global POOL
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--write", action="store_true", help="update config.py in place")
    ap.add_argument("--report", action="store_true", help="only measure the current config")
    ap.add_argument("--stages", default="free,base,ante,feature")
    ap.add_argument("--sims", type=float, default=1.0, help="sample-size multiplier")
    args = ap.parse_args()
    t0 = time.time()
    POOL = Pool(WORKERS)

    k0 = initial_knobs()
    before = measure(k0, args.sims)
    table("BEFORE", before)
    if args.report:
        for n in check(before):
            print("  !", n)
        return

    k = dict(k0)
    stages = args.stages.split(",")
    if "free" in stages:
        stage_free(k, args.sims)
    fv = free_values(k, n_of("free", args.sims))
    print("\n  free-dig values:", {f"{fs}{'S' if s else ''}": round(v, 1) for (fs, s), v in fv.items()})
    if "base" in stages:
        stage_base(k, args.sims, fv)
    if "ante" in stages:
        stage_ante(k, args.sims, fv)
    if "feature" in stages:
        stage_feature(k, args.sims, fv)

    after = measure(k, args.sims)
    table("BEFORE", before)
    table("AFTER", after)
    notes = check(after)
    for n in notes:
        print("  !", n)

    old, new = concrete(k0), concrete(k)
    changes = {p: v for p, v in new.items() if v != old[p]}
    print("\nknobs:", {n: (round(k0[n], 4), round(v, 4)) for n, v in k.items() if v != k0[n]})
    print("config changes:")
    for p, v in changes.items():
        print(f"  {'.'.join(map(str, p))}: {old[p]} -> {v}")
    if args.write and changes:
        write_config(changes)
        print("config.py updated. Next: python3 run.py")
    elif changes:
        print("(dry run; pass --write to update config.py)")
    print(f"done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
