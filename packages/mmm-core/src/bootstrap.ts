import { fitModel, type FitConfig, type ModelEstimate, TransformCache } from './fit.ts';
import { Rng } from './rng.ts';
import { interval, type Interval } from './stats.ts';
import type { Dataset, Hyper, LiftTest } from './types.ts';

export interface BootstrapConfig {
  draws: number;
  blockLength: number;
  fit: FitConfig;
}

/** Build time: coarse grid, every draw re-tuned. */
export const BUILD_BOOTSTRAP: BootstrapConfig = {
  draws: 200,
  blockLength: 8,
  fit: { grid: 'coarse', cycles: 1, folds: 3 },
};

/** Live (browser) mode: local grid around the point fit. Labeled "reduced re-tune / indicative". */
export const LIVE_BOOTSTRAP: BootstrapConfig = {
  draws: 40,
  blockLength: 8,
  fit: { grid: 'local', cycles: 1, folds: 3 },
};

/** Moving-block resample of week indices. */
export function blockRows(T: number, L: number, rng: Rng): Int32Array {
  const rows = new Int32Array(T);
  let i = 0;
  while (i < T) {
    const start = rng.int(T - L + 1);
    for (let k = 0; k < L && i < T; k++) rows[i++] = start + k;
  }
  return rows;
}

/** Redraw each lift readout from its own measurement error so test noise carries into the ranges. */
export function perturbLiftTests(tests: LiftTest[], rng: Rng): LiftTest[] {
  return tests.map((t) => {
    const se = (t.hi - t.lo) / 3.29;
    const shift = se * rng.normal();
    return { ...t, incremental: t.incremental + shift, lo: t.lo + shift, hi: t.hi + shift };
  });
}

export interface BootstrapResult {
  draws: ModelEstimate[];
}

export function bootstrap(
  ds: Dataset,
  cache: TransformCache,
  liftTests: LiftTest[],
  start: Hyper[],
  cfg: BootstrapConfig,
  seed: number,
  onProgress?: (done: number, total: number) => void,
): BootstrapResult {
  const rng = new Rng(seed);
  const draws: ModelEstimate[] = [];
  for (let d = 0; d < cfg.draws; d++) {
    const r = rng.fork(d);
    const rows = blockRows(ds.weeks, cfg.blockLength, r);
    const tests = perturbLiftTests(liftTests, r);
    const { estimate } = fitModel(ds, cache, tests, cfg.fit, start, rows);
    draws.push(estimate);
    onProgress?.(d + 1, cfg.draws);
  }
  return { draws };
}

export interface ChannelIntervals {
  contribution: Interval;
  roas: Interval;
  mroas: Interval;
}

export function channelIntervals(draws: ModelEstimate[], c: number): ChannelIntervals {
  return {
    contribution: interval(draws.map((d) => d.channels[c].contribution)),
    roas: interval(draws.map((d) => d.channels[c].roas)),
    mroas: interval(draws.map((d) => d.channels[c].mroas)),
  };
}
