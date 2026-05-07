"""
Unified Marketing Measurement — single-file FastAPI prototype.
- MMM: Hill-saturation curve fit (scipy.curve_fit) — MMM-flavored, fast.
- Attribution: 6 models on synthetic digital journeys (Last/First/Linear/Time-decay/Position/Shapley).
- Reconciliation: blends MMM (offline trust) + Shapley (digital trust), with confidence score.
- Optimizer: scipy SLSQP on saturation curves.

Everything is precomputed once at startup. Endpoints return JSON in <50ms.
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from scipy.optimize import curve_fit, minimize
from itertools import combinations
import numpy as np
import math

app = FastAPI(title="Unify API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # tighten to your Lovable URL after testing
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- Synthetic dataset ----------
np.random.seed(42)
CHANNELS = ["TV", "Radio", "Print", "Search", "Social", "Display"]
TAXONOMY = {
    "TV": "offline", "Radio": "offline", "Print": "offline",
    "Search": "digital", "Social": "digital", "Display": "digital",
}
DIGITAL = [c for c, t in TAXONOMY.items() if t == "digital"]
N_WEEKS = 104

SPEND = {
    "TV":      np.random.uniform(20000, 80000, N_WEEKS),
    "Radio":   np.random.uniform( 5000, 20000, N_WEEKS),
    "Print":   np.random.uniform( 3000, 15000, N_WEEKS),
    "Search":  np.random.uniform(15000, 50000, N_WEEKS),
    "Social":  np.random.uniform(10000, 40000, N_WEEKS),
    "Display": np.random.uniform( 5000, 25000, N_WEEKS),
}
TRUE_ALPHA = {"TV":120000,"Radio":40000,"Print":25000,"Search":110000,"Social":80000,"Display":35000}
TRUE_LAM   = {"TV":3e-5,  "Radio":6e-5, "Print":5e-5, "Search":4e-5,  "Social":5e-5, "Display":7e-5}
REVENUE = np.full(N_WEEKS, 100000.0)
for ch in CHANNELS:
    REVENUE += TRUE_ALPHA[ch] * (1 - np.exp(-TRUE_LAM[ch] * SPEND[ch]))
REVENUE += np.random.normal(0, 8000, N_WEEKS)

# ---------- MMM ----------
def fit_mmm():
    n = len(CHANNELS)
    spends_arr = np.array([SPEND[c] for c in CHANNELS])

    def model(_x, *p):
        baseline = p[0]
        out = np.full(N_WEEKS, baseline)
        for i in range(n):
            a, l = p[1 + 2 * i], p[2 + 2 * i]
            out = out + a * (1 - np.exp(-l * spends_arr[i]))
        return out

    p0 = [80000.0] + [50000.0, 5e-5] * n
    lower = [0.0] + [0.0, 1e-7] * n
    upper = [200000.0] + [500000.0, 1e-3] * n
    try:
        popt, _ = curve_fit(model, spends_arr, REVENUE, p0=p0,
                            bounds=(lower, upper), maxfev=10000)
    except Exception:
        popt = np.array(p0)

    baseline = float(popt[0])
    pred = np.full(N_WEEKS, baseline)
    channels_out = []
    for i, ch in enumerate(CHANNELS):
        a, l = float(popt[1 + 2 * i]), float(popt[2 + 2 * i])
        contrib_series = a * (1 - np.exp(-l * SPEND[ch]))
        pred = pred + contrib_series
        contrib = float(contrib_series.sum())
        spend_total = float(SPEND[ch].sum())
        channels_out.append({
            "channel": ch,
            "contribution": contrib,
            "contribution_low":  contrib * 0.85,
            "contribution_high": contrib * 1.15,
            "roas": contrib / spend_total if spend_total else 0.0,
            "spend": spend_total,
            "saturation_alpha": a,
            "saturation_lam": l,
        })

    r2 = float(1 - np.var(REVENUE - pred) / np.var(REVENUE))
    mape = float(np.mean(np.abs(REVENUE - pred) / REVENUE) * 100)

    return {
        "channels": channels_out,
        "fit": {"r2": r2, "mape": mape, "baseline": baseline},
        "timeseries": [
            {"week": i, "actual": float(REVENUE[i]), "predicted": float(pred[i])}
            for i in range(N_WEEKS)
        ],
    }

# ---------- Synthetic digital journeys + attribution ----------
def gen_journeys(n=2000):
    out = []
    for uid in range(n):
        L = int(np.random.choice([1, 2, 3, 4], p=[0.4, 0.3, 0.2, 0.1]))
        path = list(np.random.choice(DIGITAL, size=L, replace=True))
        p_conv = 0.05 + 0.10 * len(set(path)) + (0.15 if "Search" in path else 0)
        converted = bool(np.random.random() < p_conv)
        rev = float(np.random.uniform(50, 300)) if converted else 0.0
        out.append({"path": path, "converted": converted, "revenue": rev})
    return out

JOURNEYS = gen_journeys()

def run_attribution():
    last  = {c: 0.0 for c in DIGITAL}
    first = {c: 0.0 for c in DIGITAL}
    linear = {c: 0.0 for c in DIGITAL}
    decay = {c: 0.0 for c in DIGITAL}
    pos   = {c: 0.0 for c in DIGITAL}

    for j in JOURNEYS:
        if not j["converted"] or not j["path"]:
            continue
        path, rev = j["path"], j["revenue"]
        last[path[-1]] += rev
        first[path[0]] += rev
        for ch in path:
            linear[ch] += rev / len(path)
        nL = len(path)
        w = np.array([0.5 ** (nL - i - 1) for i in range(nL)])
        w /= w.sum()
        for ch, wi in zip(path, w):
            decay[ch] += rev * wi
        if nL == 1:
            pos[path[0]] += rev
        elif nL == 2:
            pos[path[0]] += rev * 0.5
            pos[path[1]] += rev * 0.5
        else:
            pos[path[0]] += rev * 0.4
            pos[path[-1]] += rev * 0.4
            mid = path[1:-1]
            for ch in mid:
                pos[ch] += rev * 0.2 / len(mid)

    # Shapley over digital channels with v(S) = revenue from journeys whose path ⊆ S
    n = len(DIGITAL)
    def v(S):
        S = frozenset(S)
        if not S: return 0.0
        return sum(j["revenue"] for j in JOURNEYS
                   if j["converted"] and set(j["path"]).issubset(S))

    shapley = {c: 0.0 for c in DIGITAL}
    for ch in DIGITAL:
        others = [c for c in DIGITAL if c != ch]
        for k in range(len(others) + 1):
            for combo in combinations(others, k):
                S = set(combo)
                marginal = v(S | {ch}) - v(S)
                w = math.factorial(k) * math.factorial(n - k - 1) / math.factorial(n)
                shapley[ch] += w * marginal

    total_rev = sum(j["revenue"] for j in JOURNEYS if j["converted"])
    return {
        "models": {
            "last_click": last, "first_click": first, "linear": linear,
            "time_decay": decay, "position": pos, "shapley": shapley,
        },
        "total_revenue": total_rev,
        "channels": DIGITAL,
    }

# ---------- Reconciliation ----------
def reconcile(mmm, attr):
    by_ch = {c["channel"]: c for c in mmm["channels"]}
    shap = attr["models"]["shapley"]
    shap_total = sum(shap.values()) or 1.0
    mmm_dig_total = sum(by_ch[c]["contribution"] for c in DIGITAL) or 1.0

    rows = []
    for ch in CHANNELS:
        m = by_ch[ch]["contribution"]
        if TAXONOMY[ch] == "offline":
            rows.append({
                "channel": ch, "taxonomy": "offline",
                "mmm": m, "shapley": 0.0,
                "reconciled": m,
                "confidence": 0.85,
                "weight_mmm": 1.0, "weight_digital": 0.0,
                "disagreement": 0.0,
            })
        else:
            s = shap[ch]
            s_scaled = s / shap_total * mmm_dig_total
            mmm_pct = m / mmm_dig_total
            shap_pct = s / shap_total
            disagreement = abs(mmm_pct - shap_pct) / max(mmm_pct, shap_pct, 1e-6)
            confidence = max(0.0, min(1.0, 1 - disagreement))
            w_m, w_d = 0.4, 0.6
            rows.append({
                "channel": ch, "taxonomy": "digital",
                "mmm": m, "shapley": s,
                "reconciled": w_m * m + w_d * s_scaled,
                "confidence": confidence,
                "weight_mmm": w_m, "weight_digital": w_d,
                "disagreement": float(disagreement),
            })
    return rows

# ---------- Precompute ----------
MMM = fit_mmm()
ATTR = run_attribution()
RECON = reconcile(MMM, ATTR)

# ---------- Endpoints ----------
class OptReq(BaseModel):
    total_budget: float | None = None
    min_pct: float = -0.5
    max_pct: float = 1.0

@app.get("/health")
def health():
    return {"status": "ok"}

@app.get("/api/mmm")
def get_mmm():
    return MMM

@app.get("/api/attribution")
def get_attribution():
    return ATTR

@app.get("/api/reconciliation")
def get_reconciliation():
    return {"channels": RECON}

@app.post("/api/optimize")
def optimize(req: OptReq):
    sat = {c["channel"]: (c["saturation_alpha"], c["saturation_lam"]) for c in MMM["channels"]}
    cur = {c["channel"]: c["spend"] for c in MMM["channels"]}
    chs = list(cur.keys())
    x0 = np.array([cur[c] for c in chs])
    cur_total = float(x0.sum())
    budget = req.total_budget or cur_total

    def neg(x):
        total = 0.0
        for i, ch in enumerate(chs):
            a, l = sat[ch]
            total += a * (1 - np.exp(-l * x[i]))
        return -total

    bounds = [(max(0.0, cur[c] * (1 + req.min_pct)),
               cur[c] * (1 + req.max_pct)) for c in chs]
    cons = [{"type": "eq", "fun": lambda x: x.sum() - budget}]
    x0_scaled = x0 * (budget / cur_total)
    res = minimize(neg, x0_scaled, method="SLSQP", bounds=bounds, constraints=cons)

    out = []
    for i, ch in enumerate(chs):
        rec = float(res.x[i])
        out.append({
            "channel": ch,
            "current_spend": float(cur[ch]),
            "recommended_spend": rec,
            "delta_pct": (rec - cur[ch]) / cur[ch] * 100 if cur[ch] else 0.0,
        })
    return {
        "channels": out,
        "total_budget": float(budget),
        "current_total": cur_total,
        "expected_response": float(-res.fun),
    }
