/**
 * Small dense solvers for the coefficient fit (p is about 15).
 * Matrices are row-major Float64Array with explicit dimension.
 */

/** Solve A x = b for symmetric positive definite A restricted to index set idx. */
export function cholSolveSubset(A: Float64Array, p: number, b: ArrayLike<number>, idx: number[]): Float64Array {
  const n = idx.length;
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[idx[i] * p + idx[j]];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        L[i * n + i] = Math.sqrt(Math.max(s, 1e-300));
      } else {
        L[i * n + j] = s / L[j * n + j];
      }
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[idx[i]];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
  return x;
}

/**
 * Minimize 0.5 b'Ab - c'b subject to b_j >= 0 for j in `nonneg`.
 * A must be symmetric positive definite. Lawson-Hanson active set, extended
 * to allow free (unbounded) variables.
 */
export function boundedQP(A: Float64Array, p: number, c: ArrayLike<number>, nonneg: boolean[]): Float64Array {
  const all = Array.from({ length: p }, (_, i) => i);
  const unc = cholSolveSubset(A, p, c, all);
  let feasible = true;
  for (let j = 0; j < p; j++) if (nonneg[j] && unc[j] < 0) feasible = false;
  if (feasible) return unc;

  const passive = new Array<boolean>(p).fill(false);
  for (let j = 0; j < p; j++) if (!nonneg[j]) passive[j] = true;
  let b = solveOn(A, p, c, passive);
  const tol = 1e-12;

  for (let outer = 0; outer < 4 * p; outer++) {
    // negative gradient w = c - A b
    let best = -1;
    let bestW = tol * (1 + maxAbs(c));
    for (let j = 0; j < p; j++) {
      if (passive[j] || !nonneg[j]) continue;
      let w = c[j];
      for (let k = 0; k < p; k++) w -= A[j * p + k] * b[k];
      if (w > bestW) {
        bestW = w;
        best = j;
      }
    }
    if (best < 0) break;
    passive[best] = true;

    for (let inner = 0; inner < 4 * p; inner++) {
      const s = solveOn(A, p, c, passive);
      let alpha = 1;
      let blocked = false;
      for (let j = 0; j < p; j++) {
        if (passive[j] && nonneg[j] && s[j] <= 0) {
          blocked = true;
          const denom = b[j] - s[j];
          const a = denom > 0 ? b[j] / denom : 0;
          if (a < alpha) alpha = a;
        }
      }
      if (!blocked) {
        b = s;
        break;
      }
      for (let j = 0; j < p; j++) b[j] = b[j] + alpha * (s[j] - b[j]);
      for (let j = 0; j < p; j++) {
        if (passive[j] && nonneg[j] && b[j] <= 1e-12) {
          passive[j] = false;
          b[j] = 0;
        }
      }
    }
  }
  for (let j = 0; j < p; j++) if (nonneg[j] && b[j] < 0) b[j] = 0;
  return b;
}

function solveOn(A: Float64Array, p: number, c: ArrayLike<number>, passive: boolean[]): Float64Array {
  const idx: number[] = [];
  for (let j = 0; j < p; j++) if (passive[j]) idx.push(j);
  const out = new Float64Array(p);
  if (idx.length === 0) return out;
  const sol = cholSolveSubset(A, p, c, idx);
  for (let i = 0; i < idx.length; i++) out[idx[i]] = sol[i];
  return out;
}

function maxAbs(c: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i]));
  return m;
}
