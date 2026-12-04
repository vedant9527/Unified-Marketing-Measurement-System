import { weeklyResponse } from './fit.ts';
import { optimize, weeklyMediaRevenue, type BudgetBounds, type DrawCurves } from './optimize.ts';
import { Rng } from './rng.ts';
import { quantile } from './stats.ts';

export interface VoiOptions {
  horizonWeeks: number;
  holdout: number;
  testWeeks: number;
  /** Relative standard error of a geo test readout. */
  liftSe: number;
  bins: number;
  noiseDraws: number;
  seed: number;
}

export const DEFAULT_VOI: VoiOptions = {
  horizonWeeks: 52,
  holdout: 0.2,
  testWeeks: 6,
  liftSe: 0.25,
  bins: 8,
  noiseDraws: 4,
  seed: 1,
};

export interface TestValue {
  channel: number;
  /** Expected gain from knowing this channel's response exactly, over the horizon. */
  evppi: number;
  /** Expected gain from running the geo test, over the horizon. */
  evsi: number;
  /** Revenue forgone in the dark geos during the test. */
  cost: number;
  /** Spend not spent in the dark geos during the test. */
  spendSaved: number;
  net: number;
  /** Width of the channel's marginal-return range now and expected after the test. */
  widthNow: number;
  widthAfter: number;
}

function weightedQuantile(vals: number[], w: number[], q: number): number {
  const idx = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
  const tot = w.reduce((s, v) => s + v, 0);
  let acc = 0;
  for (const i of idx) {
    acc += w[i] / tot;
    if (acc >= q) return vals[i];
  }
  return vals[idx[idx.length - 1]];
}

/**
 * Value of information for a geo test on each channel, from the bootstrap draws.
 * R[action][draw] is weekly ad-driven revenue for an allocation under one draw.
 * EVPPI bins draws by the channel's marginal return; EVSI simulates a noisy
 * test readout, reweights the draws by how well each explains it, and re-plans.
 */
export function valueOfInformation(
  draws: DrawCurves[],
  x0: number[],
  bounds: BudgetBounds,
  opts: VoiOptions = DEFAULT_VOI,
  channels?: number[],
): TestValue[] {
  const D = draws.length;
  const C = x0.length;
  const rng = new Rng(opts.seed);
  const aStar = optimize(draws, bounds, 200);
  const base = draws.map((d) => weeklyMediaRevenue(d, aStar));
  const value0 = base.reduce((s, v) => s + v, 0) / D;
  const out: TestValue[] = [];
  for (const c of channels ?? Array.from({ length: C }, (_, i) => i)) {
    if (bounds.lo[c] === bounds.hi[c] || x0[c] <= 0) continue;
    const mro = draws.map((d) => {
      const h = Math.max(1e-6, x0[c] * 1e-4);
      return (weeklyResponse(d[c], x0[c] + h) - weeklyResponse(d[c], x0[c] - h)) / (2 * h);
    });
    const ones = mro.map(() => 1);
    const order = mro.map((_, i) => i).sort((a, b) => mro[a] - mro[b]);
    const G = Math.max(2, Math.min(opts.bins, Math.floor(D / 4)));
    const actions: number[][] = [aStar];
    let withInfo = 0;
    for (let g = 0; g < G; g++) {
      const members = order.slice(Math.floor((g * D) / G), Math.floor(((g + 1) * D) / G));
      const sub = members.map((i) => draws[i]);
      const ag = optimize(sub, bounds, 200);
      actions.push(ag);
      let v = 0;
      for (const i of members) v += weeklyMediaRevenue(draws[i], ag);
      withInfo += v / D;
    }
    const evppi = Math.max(0, withInfo - value0) * opts.horizonWeeks;

    // revenue matrix over the candidate actions
    const R = actions.map((a) => draws.map((d) => weeklyMediaRevenue(d, a)));
    const signal = draws.map((d) => opts.holdout * opts.testWeeks * weeklyResponse(d[c], x0[c]));
    let gained = 0;
    let widthAfter = 0;
    let n = 0;
    for (let d = 0; d < D; d++) {
      for (let k = 0; k < opts.noiseDraws; k++) {
        const obs = signal[d] * (1 + opts.liftSe * rng.normal());
        const se = Math.max(opts.liftSe * Math.abs(obs), 1e-9);
        const w = signal.map((s) => Math.exp(-0.5 * ((obs - s) / se) ** 2));
        const wsum = w.reduce((s, v) => s + v, 0);
        let bestA = 0;
        let bestV = -Infinity;
        for (let a = 0; a < R.length; a++) {
          let v = 0;
          for (let j = 0; j < D; j++) v += w[j] * R[a][j];
          if (wsum > 0 && v / wsum > bestV) {
            bestV = v / wsum;
            bestA = a;
          }
        }
        gained += R[bestA][d] - base[d];
        if (wsum > 0) widthAfter += weightedQuantile(mro, w, 0.95) - weightedQuantile(mro, w, 0.05);
        n++;
      }
    }
    const evsi = Math.max(0, gained / n) * opts.horizonWeeks;
    const medEffect = quantile(draws.map((d) => weeklyResponse(d[c], x0[c])), 0.5);
    const cost = opts.holdout * opts.testWeeks * medEffect;
    out.push({
      channel: c,
      evppi,
      evsi,
      cost,
      spendSaved: opts.holdout * opts.testWeeks * x0[c],
      net: evsi - cost,
      widthNow: weightedQuantile(mro, ones, 0.95) - weightedQuantile(mro, ones, 0.05),
      widthAfter: widthAfter / n,
    });
  }
  return out.sort((a, b) => b.net - a.net);
}
