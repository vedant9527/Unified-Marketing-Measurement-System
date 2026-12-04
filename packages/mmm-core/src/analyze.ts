import { bootstrap, BUILD_BOOTSTRAP, channelIntervals, type BootstrapConfig, type ChannelIntervals } from './bootstrap.ts';
import { currentWeeklySpend, fitModel, POINT_FIT, TransformCache, weeklyResponse, type FitConfig, type ModelEstimate } from './fit.ts';
import { trueWeeklyResponse, type Scenario } from './generate.ts';
import { budgetBounds, optimize, simulate, type DrawCurves, type SimulateResult } from './optimize.ts';
import { corr, interval, quantile, type Interval } from './stats.ts';
import type { Dataset, Hyper, LiftTest } from './types.ts';
import { DEFAULT_VOI, valueOfInformation, type TestValue } from './voi.ts';

export interface AnalysisConfig {
  point: FitConfig;
  boot: BootstrapConfig;
  voi: boolean;
  seed: number;
}

export const BUILD_ANALYSIS: AnalysisConfig = { point: POINT_FIT, boot: BUILD_BOOTSTRAP, voi: true, seed: 20261203 };

export interface CurveBand {
  x: number[];
  p05: number[];
  p50: number[];
  p95: number[];
}

export interface FitAnalysis {
  calibrated: boolean;
  point: ModelEstimate;
  draws: ModelEstimate[];
  intervals: ChannelIntervals[];
  /** Model's estimate of total revenue from the digital channels (sum across draws). */
  digitalContribution: Interval;
  x0: number[];
  recommended: number[];
  bounds: { lo: number[]; hi: number[]; total: number };
  move: SimulateResult;
  tests: TestValue[];
  curves: CurveBand[];
  /** Channel pairs whose spend moves together too closely to separate without a test. */
  cannotSeparate: [number, number][];
}

export const COLLINEARITY_LIMIT = 0.85;

export function collinearPairs(ds: Dataset, tests: LiftTest[]): [number, number][] {
  const tested = new Set(tests.map((t) => t.channel));
  const out: [number, number][] = [];
  for (let a = 0; a < ds.channels.length; a++)
    for (let b = a + 1; b < ds.channels.length; b++)
      if (Math.abs(corr(ds.spend[a], ds.spend[b])) > COLLINEARITY_LIMIT && !tested.has(a) && !tested.has(b)) out.push([a, b]);
  return out;
}

export function drawCurves(draws: ModelEstimate[]): DrawCurves[] {
  return draws.map((d) => d.channels.map((c) => c.response));
}

export function curveBands(curves: DrawCurves[], x0: number[], points = 21): CurveBand[] {
  return x0.map((xc, c) => {
    const xs = Array.from({ length: points }, (_, i) => (2 * xc * i) / (points - 1));
    const band: CurveBand = { x: xs, p05: [], p50: [], p95: [] };
    for (const x of xs) {
      const v = curves.map((d) => weeklyResponse(d[c], x));
      band.p05.push(quantile(v, 0.05));
      band.p50.push(quantile(v, 0.5));
      band.p95.push(quantile(v, 0.95));
    }
    return band;
  });
}

/** Fit + bootstrap + plan + value of information for one dataset. */
export function analyzeDataset(
  ds: Dataset,
  liftTests: LiftTest[],
  cfg: AnalysisConfig,
  onProgress?: (done: number, total: number) => void,
): FitAnalysis {
  const cache = new TransformCache(ds);
  const { estimate: point } = fitModel(ds, cache, liftTests, cfg.point);
  const start: Hyper[] = point.channels.map((c) => c.hyper);
  const { draws } = bootstrap(ds, cache, liftTests, start, cfg.boot, cfg.seed, onProgress);
  const curves = drawCurves(draws);
  const x0 = currentWeeklySpend(ds);
  const bounds = budgetBounds(x0);
  const recommended = optimize(curves, bounds);
  const digital = ds.channels.map((c, i) => (c.kind === 'digital' ? i : -1)).filter((i) => i >= 0);
  return {
    calibrated: liftTests.length > 0,
    point,
    draws,
    intervals: ds.channels.map((_, c) => channelIntervals(draws, c)),
    digitalContribution: interval(draws.map((d) => digital.reduce((s, c) => s + d.channels[c].contribution, 0))),
    x0,
    recommended,
    bounds,
    move: simulate(curves, x0, recommended),
    tests: cfg.voi ? valueOfInformation(curves, x0, bounds, { ...DEFAULT_VOI, seed: cfg.seed }) : [],
    curves: curveBands(curves, x0),
    cannotSeparate: collinearPairs(ds, liftTests),
  };
}

export interface ScenarioAnalysis {
  scenario: Scenario;
  uncalibrated: FitAnalysis;
  calibrated: FitAnalysis;
  /** Change in weekly ad-driven revenue under the simulated answer key's curves. */
  trueMove: { calibrated: number; calibratedPct: number; uncalibrated: number; uncalibratedPct: number };
}

export function trueMoveFor(s: Scenario, x0: number[], x1: number[]): { delta: number; pct: number } {
  let before = 0;
  let after = 0;
  s.truth.response.forEach((r, c) => {
    before += trueWeeklyResponse(r, x0[c]);
    after += trueWeeklyResponse(r, x1[c]);
  });
  return { delta: after - before, pct: (after - before) / before };
}

export function analyzeScenario(
  s: Scenario,
  cfg: AnalysisConfig = BUILD_ANALYSIS,
  onProgress?: (stage: string, done: number, total: number) => void,
): ScenarioAnalysis {
  const uncalibrated = analyzeDataset(s.data, [], cfg, (d, t) => onProgress?.('uncalibrated', d, t));
  const calibrated = analyzeDataset(s.data, s.liftTests, cfg, (d, t) => onProgress?.('calibrated', d, t));
  const tc = trueMoveFor(s, calibrated.x0, calibrated.recommended);
  const tu = trueMoveFor(s, uncalibrated.x0, uncalibrated.recommended);
  return {
    scenario: s,
    uncalibrated,
    calibrated,
    trueMove: { calibrated: tc.delta, calibratedPct: tc.pct, uncalibrated: tu.delta, uncalibratedPct: tu.pct },
  };
}

export interface Recovery {
  contribution: boolean[];
  roas: boolean[];
  mroas: boolean[];
}

const within = (v: number, i: Interval) => v >= i.p05 && v <= i.p95;

export function recovery(s: Scenario, fit: FitAnalysis): Recovery {
  return {
    contribution: fit.intervals.map((iv, c) => within(s.truth.contribution[c], iv.contribution)),
    roas: fit.intervals.map((iv, c) => within(s.truth.roas[c], iv.roas)),
    mroas: fit.intervals.map((iv, c) => within(s.truth.mroas[c], iv.mroas)),
  };
}
