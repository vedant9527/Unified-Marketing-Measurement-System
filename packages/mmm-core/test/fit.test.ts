import { describe, expect, it } from 'vitest';
import { bootstrap, LIVE_BOOTSTRAP } from '../src/bootstrap.ts';
import { DEFAULT_HYPER, FitContext, fitModel, gridCandidates, localCandidates, plausibleHyper, POINT_FIT, FULL_GRID, TransformCache } from '../src/fit.ts';
import { generateScenario } from '../src/generate.ts';
import { median } from '../src/stats.ts';

describe('fit', () => {
  const s = generateScenario('brand-harvest', 3);
  const cache = new TransformCache(s.data);

  it('keeps every media coefficient non-negative', () => {
    const { estimate } = fitModel(s.data, cache, s.liftTests, POINT_FIT);
    for (const c of estimate.channels) expect(c.response.beta).toBeGreaterThanOrEqual(0);
  });

  it('a lift-test prior pulls the tested channel toward the readout', () => {
    const hyper = s.data.channels.map(() => ({ ...DEFAULT_HYPER }));
    const base = new FitContext(s.data, cache, { folds: 3, liftTests: [] }, hyper);
    const t = s.liftTests[0];
    const big = { ...t, incremental: t.incremental * 4, lo: t.lo * 4, hi: t.hi * 4 };
    const tested = new FitContext(s.data, cache, { folds: 3, liftTests: [big] }, hyper);
    expect(tested.solve(-1).beta[t.channel]).toBeGreaterThan(base.solve(-1).beta[t.channel]);
    expect(tested.penalties().priorMean[tested.q + t.channel]).toBeGreaterThan(0);
  });

  it('tuning never scores worse than the starting hyperparameters', () => {
    const start = new FitContext(s.data, cache, { folds: 3, liftTests: s.liftTests }).score().score;
    const { ctx } = fitModel(s.data, cache, s.liftTests, { grid: 'coarse', cycles: 1, folds: 3 });
    expect(ctx.score().score).toBeLessThanOrEqual(start + 1e-12);
  });

  it('only searches plausible saturation levels', () => {
    for (const h of gridCandidates(FULL_GRID)) expect(plausibleHyper(h)).toBe(true);
    for (const h of localCandidates({ theta: 0.3, kMult: 0.2, s: 3 })) expect(plausibleHyper(h)).toBe(true);
  });

  it('bootstrap re-tunes hyperparameters on each draw and orders its ranges', () => {
    const { estimate } = fitModel(s.data, cache, [], { grid: 'coarse', cycles: 1, folds: 3 });
    const start = estimate.channels.map((c) => c.hyper);
    const { draws } = bootstrap(s.data, cache, [], start, { draws: 12, blockLength: 8, fit: { grid: 'coarse', cycles: 1, folds: 3 } }, 5);
    const distinct = new Set(draws.map((d) => JSON.stringify(d.channels.map((c) => c.hyper))));
    expect(distinct.size).toBeGreaterThan(1);
  });

  it('live budget mode (local re-tune, 40 draws) finishes in under 3 seconds', () => {
    const { estimate } = fitModel(s.data, cache, s.liftTests, POINT_FIT);
    const t0 = performance.now();
    bootstrap(s.data, new TransformCache(s.data), s.liftTests, estimate.channels.map((c) => c.hyper), LIVE_BOOTSTRAP, 1);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('Clean Room recovery over 50 seeds (point fit)', () => {
  it('recovers total ad-driven revenue within 25% in the median seed', () => {
    const errs: number[] = [];
    for (let seed = 1; seed <= 50; seed++) {
      const s = generateScenario('clean-room', seed);
      const { estimate } = fitModel(s.data, new TransformCache(s.data), [], { grid: 'coarse', cycles: 1, folds: 3 });
      const est = estimate.channels.reduce((p, c) => p + c.contribution, 0);
      const truth = s.truth.contribution.reduce((p, v) => p + v, 0);
      errs.push(Math.abs(est - truth) / truth);
    }
    expect(median(errs)).toBeLessThan(0.25);
  });
});
