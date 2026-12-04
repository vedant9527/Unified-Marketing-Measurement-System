import { describe, expect, it } from 'vitest';
import {
  geometricAdstock,
  geometricSteadyState,
  hill,
  hillDeriv,
  logisticSat,
  logisticSatDeriv,
  weibullAdstock,
  weibullWeights,
} from '../src/transforms.ts';

describe('transforms', () => {
  it('geometric adstock matches hand-computed values', () => {
    const a = geometricAdstock([100, 0, 0, 50], 0.5);
    expect(Array.from(a)).toEqual([100, 50, 25, 62.5]);
  });

  it('geometric adstock converges to x / (1 - theta)', () => {
    const a = geometricAdstock(new Array(400).fill(10), 0.7);
    expect(a[399]).toBeCloseTo(geometricSteadyState(10, 0.7), 9);
  });

  it('hill is 0.5 at K and matches reference values', () => {
    expect(hill(3, 3, 2.2)).toBeCloseTo(0.5, 12);
    expect(hill(2, 1, 2)).toBeCloseTo(0.8, 12);
    expect(hill(1, 2, 1)).toBeCloseTo(1 / 3, 12);
    expect(hill(0, 2, 1)).toBe(0);
  });

  it('hill derivative matches a finite difference', () => {
    for (const [a, K, s] of [
      [1.3, 2, 1.5],
      [5, 2, 0.7],
      [0.4, 1, 3],
    ]) {
      const h = 1e-6;
      const fd = (hill(a + h, K, s) - hill(a - h, K, s)) / (2 * h);
      expect(hillDeriv(a, K, s)).toBeCloseTo(fd, 6);
    }
  });

  it('weibull weights sum to 1 and a shape > 1 peaks after week 0', () => {
    const w = weibullWeights(2.5, 4.5);
    expect(w.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 12);
    const peak = Array.from(w).indexOf(Math.max(...w));
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(peak).toBeLessThanOrEqual(4);
    const out = weibullAdstock([1, 0, 0, 0], w);
    expect(Array.from(out)).toEqual(Array.from(w.slice(0, 4)));
  });

  it('logistic saturation is 0 at 0, increasing, and its derivative is right', () => {
    expect(logisticSat(0, 3)).toBe(0);
    expect(logisticSat(10, 3)).toBeGreaterThan(logisticSat(5, 3));
    const h = 1e-6;
    expect(logisticSatDeriv(2, 3)).toBeCloseTo((logisticSat(2 + h, 3) - logisticSat(2 - h, 3)) / (2 * h), 6);
  });
});
