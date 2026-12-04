import { describe, expect, it } from 'vitest';
import { analyzeDataset } from '../src/analyze.ts';
import { weeklyResponse } from '../src/fit.ts';
import { generateScenario } from '../src/generate.ts';
import { budgetBounds, optimize, simulate, weeklyMediaRevenue, type DrawCurves } from '../src/optimize.ts';
import { valueOfInformation } from '../src/voi.ts';
import { FAST } from './helpers.ts';

const s = generateScenario('brand-harvest', 4);
const fit = analyzeDataset(s.data, s.liftTests, FAST);
const curves: DrawCurves[] = fit.draws.map((d) => d.channels.map((c) => c.response));
const avg = (x: number[]) => curves.reduce((p, d) => p + weeklyMediaRevenue(d, x), 0) / curves.length;

describe('optimizer', () => {
  it('works in weekly units: holds the weekly budget and the ±30% caps', () => {
    const W = fit.x0.reduce((p, v) => p + v, 0);
    expect(fit.recommended.reduce((p, v) => p + v, 0)).toBeCloseTo(W, 6);
    // weekly, not 104-week totals: comparable to one week of spend
    const weeklyMean = s.data.spend.reduce((p, x) => p + x.subarray(91).reduce((a, v) => a + v, 0) / 13, 0);
    expect(W).toBeCloseTo(weeklyMean, 6);
    fit.recommended.forEach((v, c) => {
      expect(v).toBeGreaterThanOrEqual(0.7 * fit.x0[c] - 1e-6);
      expect(v).toBeLessThanOrEqual(1.3 * fit.x0[c] + 1e-6);
    });
  });

  it('keeps frozen channels fixed and still holds the total', () => {
    const frozen = [true, false, false, false, false, false];
    const b = budgetBounds(fit.x0, undefined, frozen);
    const x = optimize(curves, b);
    expect(x[0]).toBe(fit.x0[0]);
    expect(x.reduce((p, v) => p + v, 0)).toBeCloseTo(b.total, 6);
  });

  it('never does worse than current spend on the expected curves', () => {
    expect(avg(fit.recommended)).toBeGreaterThanOrEqual(avg(fit.x0) - 1e-6);
  });

  it('is close to a brute-force search on two channels', () => {
    const two = curves.map((d) => [d[3], d[4]]);
    const x0 = [fit.x0[3], fit.x0[4]];
    const b = budgetBounds(x0);
    const g = optimize(two, b, 1000);
    let best = -Infinity;
    for (let i = 0; i <= 2000; i++) {
      const a = b.lo[0] + ((b.hi[0] - b.lo[0]) * i) / 2000;
      const rest = b.total - a;
      if (rest < b.lo[1] - 1e-9 || rest > b.hi[1] + 1e-9) continue;
      const v = two.reduce((p, d) => p + weeklyResponse(d[0], a) + weeklyResponse(d[1], rest), 0);
      best = Math.max(best, v);
    }
    const gv = two.reduce((p, d) => p + weeklyResponse(d[0], g[0]) + weeklyResponse(d[1], g[1]), 0);
    expect(gv).toBeGreaterThan(best * (1 - 1e-4));
  });

  it('simulate reports ordered ranges and a chance of gain', () => {
    const r = simulate(curves, fit.x0, fit.recommended);
    expect(r.delta.p05).toBeLessThanOrEqual(r.delta.p50);
    expect(r.delta.p50).toBeLessThanOrEqual(r.delta.p95);
    expect(r.pLift).toBeGreaterThanOrEqual(0);
    expect(r.pLift).toBeLessThanOrEqual(1);
  });
});

describe('value of information', () => {
  const tests = valueOfInformation(curves, fit.x0, budgetBounds(fit.x0));
  it('is non-negative and ranked by value minus cost', () => {
    expect(tests.length).toBe(6);
    for (let i = 0; i < tests.length; i++) {
      expect(tests[i].evppi).toBeGreaterThanOrEqual(0);
      expect(tests[i].evsi).toBeGreaterThanOrEqual(0);
      expect(tests[i].cost).toBeGreaterThanOrEqual(0);
      if (i > 0) expect(tests[i - 1].net).toBeGreaterThanOrEqual(tests[i].net);
    }
  });

  it('a test narrows the marginal-return range on average', () => {
    const now = tests.reduce((p, t) => p + t.widthNow, 0);
    const after = tests.reduce((p, t) => p + t.widthAfter, 0);
    expect(after).toBeLessThan(now);
  });

  it('skips channels frozen in place', () => {
    const t = valueOfInformation(curves, fit.x0, budgetBounds(fit.x0, undefined, [false, false, false, true, false, false]));
    expect(t.find((x) => x.channel === 3)).toBeUndefined();
  });
});
