import { describe, expect, it } from 'vitest';
import { boundedQP } from '../src/linalg.ts';
import { Rng } from '../src/rng.ts';

/** KKT check for min 0.5 b'Ab - c'b, b_j >= 0 on `nonneg`. */
function kkt(A: Float64Array, p: number, c: number[], nonneg: boolean[], b: Float64Array) {
  for (let j = 0; j < p; j++) {
    let g = -c[j];
    for (let k = 0; k < p; k++) g += A[j * p + k] * b[k];
    if (!nonneg[j]) expect(Math.abs(g)).toBeLessThan(1e-7);
    else if (b[j] > 1e-9) expect(Math.abs(g)).toBeLessThan(1e-7);
    else expect(g).toBeGreaterThan(-1e-7);
    if (nonneg[j]) expect(b[j]).toBeGreaterThanOrEqual(0);
  }
}

describe('boundedQP', () => {
  it('returns the unconstrained solution when it is feasible', () => {
    const A = Float64Array.from([2, 0, 0, 4]);
    const b = boundedQP(A, 2, [2, 4], [true, true]);
    expect(b[0]).toBeCloseTo(1, 12);
    expect(b[1]).toBeCloseTo(1, 12);
  });

  it('satisfies KKT conditions on random problems with mixed free and nonnegative variables', () => {
    const rng = new Rng(3);
    for (let trial = 0; trial < 200; trial++) {
      const p = 3 + rng.int(10);
      const n = p + 5;
      const X = Array.from({ length: n * p }, () => rng.normal());
      const A = new Float64Array(p * p);
      for (let i = 0; i < p; i++)
        for (let j = 0; j < p; j++) {
          let s = i === j ? 1e-6 : 0;
          for (let r = 0; r < n; r++) s += X[r * p + i] * X[r * p + j];
          A[i * p + j] = s;
        }
      const c = Array.from({ length: p }, () => 3 * rng.normal());
      const nonneg = Array.from({ length: p }, (_, j) => j >= 2 && rng.uniform() < 0.8);
      kkt(A, p, c, nonneg, boundedQP(A, p, c, nonneg));
    }
  });
});
