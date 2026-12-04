import type { FitResult, ScenarioResult } from '@overclaim/mmm-core/schema';

/**
 * Revenue change a plan gives under the simulation's real curves, as a share
 * of today's ad revenue (interpolated on the exported answer-key curves).
 */
export function answerKeyDelta(sc: ScenarioResult, fit: FitResult, x0: number[], plan: number[]): number {
  const at = (c: number, xv: number) => {
    const xs = fit.curves[c].x;
    const ys = sc.truth.curves[c];
    for (let i = 1; i < xs.length; i++) if (xv <= xs[i]) return ys[i - 1] + ((xv - xs[i - 1]) / (xs[i] - xs[i - 1] || 1)) * (ys[i] - ys[i - 1]);
    const n = xs.length - 1;
    return ys[n] + ((xv - xs[n]) * (ys[n] - ys[n - 1])) / (xs[n] - xs[n - 1] || 1);
  };
  let before = 0;
  let after = 0;
  x0.forEach((v, c) => {
    before += at(c, v);
    after += at(c, plan[c]);
  });
  return (after - before) / before;
}
