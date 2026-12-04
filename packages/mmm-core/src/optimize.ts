import { weeklyResponse } from './fit.ts';
import { interval, type Interval } from './stats.ts';
import type { ResponseParams } from './types.ts';

/** One bootstrap draw's response parameters for every channel. */
export type DrawCurves = ResponseParams[];

export interface BudgetBounds {
  lo: number[];
  hi: number[];
  total: number;
}

export const MAX_SHIFT = 0.3;

/**
 * Weekly bounds: each unfrozen channel within [0.7, 1.3] x current spend,
 * scaled if the total budget changes; frozen channels (in a lift test) stay put.
 */
export function budgetBounds(x0: number[], total?: number, frozen?: boolean[]): BudgetBounds {
  const W0 = x0.reduce((s, v) => s + v, 0);
  const W = total ?? W0;
  const frozenSum = x0.reduce((s, v, c) => s + (frozen?.[c] ? v : 0), 0);
  const free0 = W0 - frozenSum;
  const scale = free0 > 0 ? Math.max(0, W - frozenSum) / free0 : 1;
  const lo = x0.map((v, c) => (frozen?.[c] ? v : v * scale * (1 - MAX_SHIFT)));
  const hi = x0.map((v, c) => (frozen?.[c] ? v : v * scale * (1 + MAX_SHIFT)));
  return { lo, hi, total: frozenSum + scale * free0 };
}

/** Mean weekly response across draws for channel c at spend x. */
function avgResponse(draws: DrawCurves[], c: number, x: number): number {
  let s = 0;
  for (const d of draws) s += weeklyResponse(d[c], x);
  return s / draws.length;
}

/**
 * Greedy water-filling on the expected (draw-averaged) weekly response:
 * start every channel at its floor and hand out the rest in small steps to
 * whichever channel returns the most for the next step.
 */
export function optimize(draws: DrawCurves[], bounds: BudgetBounds, steps = 400): number[] {
  const C = bounds.lo.length;
  const x = bounds.lo.slice();
  let remaining = bounds.total - x.reduce((s, v) => s + v, 0);
  if (remaining <= 0) return x;
  const delta = remaining / steps;
  const cur = x.map((v, c) => avgResponse(draws, c, v));
  while (remaining > 1e-9) {
    const step = Math.min(delta, remaining);
    let best = -1;
    let bestGain = -Infinity;
    let bestVal = 0;
    for (let c = 0; c < C; c++) {
      if (x[c] + step > bounds.hi[c] + 1e-9) continue;
      const v = avgResponse(draws, c, x[c] + step);
      const gain = v - cur[c];
      if (gain > bestGain) {
        bestGain = gain;
        best = c;
        bestVal = v;
      }
    }
    if (best < 0) break;
    x[best] += step;
    cur[best] = bestVal;
    remaining -= step;
  }
  return x;
}

export function weeklyMediaRevenue(curves: DrawCurves, x: number[]): number {
  let s = 0;
  for (let c = 0; c < x.length; c++) s += weeklyResponse(curves[c], x[c]);
  return s;
}

export interface SimulateResult {
  /** Change in weekly revenue across draws. */
  delta: Interval;
  /** Change as a share of current weekly ad-driven revenue. */
  deltaPct: Interval;
  /** Share of draws where the move raises revenue. */
  pLift: number;
}

export function simulate(draws: DrawCurves[], x0: number[], x1: number[]): SimulateResult {
  const deltas: number[] = [];
  const pcts: number[] = [];
  let wins = 0;
  for (const d of draws) {
    const base = weeklyMediaRevenue(d, x0);
    const dlt = weeklyMediaRevenue(d, x1) - base;
    deltas.push(dlt);
    pcts.push(base > 0 ? dlt / base : 0);
    if (dlt > 0) wins++;
  }
  return { delta: interval(deltas), deltaPct: interval(pcts), pLift: wins / draws.length };
}
