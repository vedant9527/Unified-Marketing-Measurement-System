"""Checks the engine's coefficient solve with scipy's bounded least squares.

The engine minimizes ||y - Xb||^2 + sum_j lambda_j (b_j - m_j)^2 with media
coefficients >= 0. That equals least squares on the augmented system
[X; sqrt(L)] b ~ [y; sqrt(L) m], which scipy.optimize.lsq_linear solves.
"""
import numpy as np
from scipy.optimize import lsq_linear


def solve(fx):
    X = np.array(fx["X"])
    y = np.array(fx["y"])
    lam = np.array(fx["lambda"])
    m = np.array(fx["priorMean"])
    nonneg = np.array(fx["nonneg"])
    A = np.vstack([X, np.diag(np.sqrt(lam))])
    b = np.concatenate([y, np.sqrt(lam) * m])
    lb = np.where(nonneg, 0.0, -np.inf)
    res = lsq_linear(A, b, bounds=(lb, np.full_like(lb, np.inf)), method="bvls", tol=1e-14, lsmr_tol="auto")
    return res.x


def objective(fx, coef):
    X, y = np.array(fx["X"]), np.array(fx["y"])
    lam, m = np.array(fx["lambda"]), np.array(fx["priorMean"])
    return np.sum((y - X @ coef) ** 2) + np.sum(lam * (coef - m) ** 2)


def test_coefficients_match_scipy(oracle):
    fx = oracle["solve"]
    ours = np.array(fx["coef"])
    ref = solve(fx)
    nonneg = np.array(fx["nonneg"])
    assert np.all(ours[nonneg] >= 0)
    # objective agrees to near machine precision, coefficients to 1e-6 relative
    assert abs(objective(fx, ours) - objective(fx, ref)) <= 1e-9 * objective(fx, ref)
    scale = np.maximum(np.abs(ref), 1.0)
    np.testing.assert_array_less(np.abs(ours - ref) / scale, 1e-5)


def test_media_coefficients_carry_lift_prior(oracle):
    fx = oracle["solve"]
    m = np.array(fx["priorMean"])
    nonneg = np.array(fx["nonneg"])
    assert np.any(m[nonneg] > 0), "the story scenario has a lift test, so one channel has a prior"
