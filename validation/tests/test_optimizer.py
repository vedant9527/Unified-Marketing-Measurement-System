"""Checks budget units and optimizer quality against scipy SLSQP."""
import csv
from pathlib import Path

import numpy as np
from scipy.optimize import minimize

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def weekly_response(params, x):
    beta, theta, K, s = params
    a = x / (1 - theta)
    if a <= 0:
        return 0.0
    r = (a / K) ** s
    return beta * r / (1 + r)


def expected_revenue(draws, x):
    return float(np.mean([sum(weekly_response(d[c], x[c]) for c in range(len(x))) for d in draws]))


def test_budget_is_weekly_and_held(oracle):
    o = oracle["optimizer"]
    rows = list(csv.DictReader((FIXTURES / "brand-harvest.csv").open()))
    channels = [k for k in rows[0] if k.startswith("spend_")]
    last13 = rows[-13:]
    x0 = [np.mean([float(r[c]) for r in last13]) for c in channels]
    np.testing.assert_allclose(o["x0"], x0, rtol=1e-6)  # mean of the last 13 weeks, not 104-week totals
    assert abs(sum(o["recommended"]) - sum(o["x0"])) < 1e-6 * sum(o["x0"])
    for v, lo, hi in zip(o["recommended"], o["lo"], o["hi"]):
        assert lo - 1e-6 <= v <= hi + 1e-6
    for x, lo, hi in zip(o["x0"], o["lo"], o["hi"]):
        np.testing.assert_allclose([lo, hi], [0.7 * x, 1.3 * x], rtol=1e-9)


def test_objective_recomputes(oracle):
    o = oracle["optimizer"]
    np.testing.assert_allclose(expected_revenue(o["draws"], o["recommended"]), o["objective"], rtol=1e-9)


def test_greedy_is_within_half_a_percent_of_slsqp(oracle):
    o = oracle["optimizer"]
    draws, lo, hi, total = o["draws"], np.array(o["lo"]), np.array(o["hi"]), o["total"]
    best = -np.inf
    for start in [np.array(o["x0"]), np.array(o["recommended"]), (lo + hi) / 2 * total / np.sum((lo + hi) / 2)]:
        res = minimize(
            lambda x: -expected_revenue(draws, x),
            start,
            method="SLSQP",
            bounds=list(zip(lo, hi)),
            constraints=[{"type": "eq", "fun": lambda x: np.sum(x) - total}],
            options={"maxiter": 500, "ftol": 1e-10},
        )
        if res.success:
            best = max(best, -res.fun)
    ours = expected_revenue(draws, o["recommended"])
    current = expected_revenue(draws, o["x0"])
    gain_ref = best - current
    assert ours >= best - 0.005 * abs(best), (ours, best)
    if gain_ref > 0:
        assert (ours - current) >= 0.9 * gain_ref
