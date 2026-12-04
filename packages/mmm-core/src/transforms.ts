/**
 * Media transforms. The model uses geometric adstock + Hill saturation.
 * The scenario generator uses Weibull adstock + logistic saturation, so the
 * model is deliberately wrong about the shape of the world (except Clean Room).
 */

/** Geometric adstock: a_t = x_t + theta * a_{t-1}, a_{-1} = 0. */
export function geometricAdstock(x: ArrayLike<number>, theta: number): Float64Array {
  const out = new Float64Array(x.length);
  let carry = 0;
  for (let t = 0; t < x.length; t++) {
    carry = x[t] + theta * carry;
    out[t] = carry;
  }
  return out;
}

/** Steady-state level of geometric adstock under constant weekly spend x. */
export function geometricSteadyState(x: number, theta: number): number {
  return x / (1 - theta);
}

/** Hill saturation in [0, 1): a^s / (a^s + K^s). */
export function hill(a: number, K: number, s: number): number {
  if (a <= 0) return 0;
  const r = Math.pow(a / K, s);
  return r / (1 + r);
}

export function hillSeries(a: ArrayLike<number>, K: number, s: number): Float64Array {
  const out = new Float64Array(a.length);
  for (let t = 0; t < a.length; t++) out[t] = hill(a[t], K, s);
  return out;
}

/** d/da of hill(a; K, s). */
export function hillDeriv(a: number, K: number, s: number): number {
  if (a <= 0) return s < 1 ? Infinity : s === 1 ? 1 / K : 0;
  const r = Math.pow(a / K, s);
  return (s * r) / (a * (1 + r) * (1 + r));
}

/** Weibull-pdf lag weights, normalized to sum to 1 (steady state = spend). */
export function weibullWeights(shape: number, scale: number, maxLag = 13): Float64Array {
  const w = new Float64Array(maxLag);
  let total = 0;
  for (let l = 0; l < maxLag; l++) {
    const x = l + 0.5; // pdf evaluated at the middle of each week
    const v = (shape / scale) * Math.pow(x / scale, shape - 1) * Math.exp(-Math.pow(x / scale, shape));
    w[l] = v;
    total += v;
  }
  for (let l = 0; l < maxLag; l++) w[l] /= total;
  return w;
}

export function weibullAdstock(x: ArrayLike<number>, weights: ArrayLike<number>): Float64Array {
  const out = new Float64Array(x.length);
  for (let t = 0; t < x.length; t++) {
    let acc = 0;
    for (let l = 0; l < weights.length && l <= t; l++) acc += weights[l] * x[t - l];
    out[t] = acc;
  }
  return out;
}

/** Logistic saturation, 0 at 0 and approaching 1: 2/(1+e^(-a/lambda)) - 1. */
export function logisticSat(a: number, lambda: number): number {
  return 2 / (1 + Math.exp(-a / lambda)) - 1;
}

export function logisticSatDeriv(a: number, lambda: number): number {
  const e = Math.exp(-a / lambda);
  return (2 * e) / (lambda * (1 + e) * (1 + e));
}
