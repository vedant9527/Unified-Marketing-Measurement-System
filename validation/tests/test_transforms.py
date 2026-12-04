"""Independent re-implementation of the model's media transforms."""
import numpy as np


def geometric_adstock(x, theta):
    out = np.zeros_like(x)
    carry = 0.0
    for t, v in enumerate(x):
        carry = v + theta * carry
        out[t] = carry
    return out


def hill(a, K, s):
    a = np.asarray(a, dtype=float)
    out = np.zeros_like(a)
    pos = a > 0
    r = (a[pos] / K) ** s
    out[pos] = r / (1 + r)
    return out


def test_adstock_matches_engine(oracle):
    t = oracle["transforms"]
    x = np.array(t["spend"])
    np.testing.assert_allclose(geometric_adstock(x, t["theta"]), t["adstock"], rtol=1e-12, atol=1e-9)


def test_hill_matches_engine(oracle):
    t = oracle["transforms"]
    a = geometric_adstock(np.array(t["spend"]), t["theta"])
    np.testing.assert_allclose(hill(a, t["K"], t["s"]), t["hill"], rtol=1e-12, atol=1e-9)


def test_hill_reference_values():
    np.testing.assert_allclose(hill([3.0], 3.0, 2.2), [0.5], atol=1e-12)
    np.testing.assert_allclose(hill([2.0], 1.0, 2.0), [0.8], atol=1e-12)
