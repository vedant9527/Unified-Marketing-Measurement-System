import { boundedQP } from './linalg.ts';
import { median } from './stats.ts';
import { geometricAdstock, hill, hillSeries } from './transforms.ts';
import type { Dataset, Hyper, LiftTest, ResponseParams } from './types.ts';

export interface Grid {
  theta: number[];
  kMult: number[];
  s: number[];
}

export const FULL_GRID: Grid = {
  theta: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9],
  kMult: [0.2, 0.35, 0.5, 0.7, 1.0, 1.5],
  s: [0.5, 0.8, 1.2, 1.8, 2.4, 3.0],
};

export const COARSE_GRID: Grid = {
  theta: [0, 0.3, 0.6, 0.85],
  kMult: [0.25, 0.6, 1.2],
  s: [0.8, 1.6, 2.8],
};

export const DEFAULT_HYPER: Hyper = { theta: 0.3, kMult: 0.7, s: 1.2 };

/** Weight of lift-calibration error in the hyperparameter score. */
export const CAL_WEIGHT = 0.5;
/** z-width of a 90% interval (2 x 1.645). */
export const Z90_WIDTH = 3.29;

const EPS_RIDGE = 1e-6;
/**
 * Light ridge on each channel's average weekly contribution (beta * mean of its
 * transformed media). Near-constant media columns are otherwise
 * interchangeable with the intercept; this sends that unidentified level to
 * the baseline instead of an arbitrary channel.
 */
export const CONTRIB_RIDGE = 0.002;

/** Number of baseline columns: intercept, trend, 2 Fourier pairs, holiday, controls. */
export function baselineCount(ds: Dataset): number {
  return 7 + ds.controls.length;
}

/** Baseline design value for week t, column j. */
export function baselineColumns(ds: Dataset): Float64Array[] {
  const T = ds.weeks;
  const cols: Float64Array[] = [];
  const mk = (f: (t: number) => number) => {
    const c = new Float64Array(T);
    for (let t = 0; t < T; t++) c[t] = f(t);
    cols.push(c);
  };
  const P = 52.18;
  mk(() => 1);
  mk((t) => t / (T - 1));
  mk((t) => Math.sin((2 * Math.PI * t) / P));
  mk((t) => Math.cos((2 * Math.PI * t) / P));
  mk((t) => Math.sin((4 * Math.PI * t) / P));
  mk((t) => Math.cos((4 * Math.PI * t) / P));
  mk((t) => ds.holidays[t]);
  for (const c of ds.controls) mk((t) => c[t]);
  return cols;
}

/**
 * Caches transformed media series per channel and hyperparameter setting.
 * Transforms always run on the full original series; bootstrap draws only
 * change which rows enter the regression.
 */
export class TransformCache {
  private adstock = new Map<string, Float64Array>();
  private medians = new Map<string, number>();
  private hills = new Map<string, Float64Array>();
  constructor(private ds: Dataset) {}

  adstocked(c: number, theta: number): Float64Array {
    const key = `${c}|${theta}`;
    let a = this.adstock.get(key);
    if (!a) {
      a = geometricAdstock(this.ds.spend[c], theta);
      this.adstock.set(key, a);
    }
    return a;
  }

  /** Median of the nonzero adstocked spend; K is expressed as a multiple of this. */
  scale(c: number, theta: number): number {
    const key = `${c}|${theta}`;
    let m = this.medians.get(key);
    if (m === undefined) {
      const a = Array.from(this.adstocked(c, theta)).filter((v) => v > 0);
      m = a.length ? median(a) : 1;
      this.medians.set(key, m);
    }
    return m;
  }

  spend(c: number): Float64Array {
    return this.ds.spend[c];
  }

  K(c: number, h: Hyper): number {
    return h.kMult * this.scale(c, h.theta);
  }

  transformed(c: number, h: Hyper): Float64Array {
    const key = `${c}|${h.theta}|${h.kMult}|${h.s}`;
    let v = this.hills.get(key);
    if (!v) {
      v = hillSeries(this.adstocked(c, h.theta), this.K(c, h), h.s);
      this.hills.set(key, v);
    }
    return v;
  }
}

export interface FitOptions {
  folds: number;
  /** Rows (week indices) entering the regression; defaults to all weeks in order. */
  rows?: Int32Array;
  liftTests: LiftTest[];
}

export interface CoefSolution {
  beta: Float64Array;
  base: Float64Array;
}

/**
 * Regression state for one set of rows. Keeps per-fold Gram matrices so that
 * changing one channel's hyperparameters only updates one row/column.
 */
export class FitContext {
  readonly n: number;
  readonly q: number;
  readonly C: number;
  readonly p: number;
  readonly rows: Int32Array;
  readonly y: Float64Array;
  readonly cols: Float64Array[];
  readonly foldOf: Int32Array;
  readonly F: number;
  private gram: Float64Array[];
  private xty: Float64Array[];
  readonly hyper: Hyper[];
  sigma2 = 1;
  private lambda: Float64Array;
  private priorMean: Float64Array;
  liftTests: LiftTest[];

  constructor(
    readonly ds: Dataset,
    readonly cache: TransformCache,
    opts: FitOptions,
    initHyper?: Hyper[],
  ) {
    const T = ds.weeks;
    this.rows = opts.rows ?? Int32Array.from({ length: T }, (_, i) => i);
    this.n = this.rows.length;
    this.liftTests = opts.liftTests;
    const base = baselineColumns(ds);
    this.q = base.length;
    this.C = ds.channels.length;
    this.p = this.q + this.C;
    this.F = Math.max(1, opts.folds);
    this.y = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) this.y[i] = ds.revenue[this.rows[i]];
    this.cols = [];
    for (const b of base) this.cols.push(this.pick(b));
    this.hyper = [];
    for (let c = 0; c < this.C; c++) {
      const h = initHyper?.[c] ?? DEFAULT_HYPER;
      this.hyper.push({ ...h });
      this.cols.push(this.pick(cache.transformed(c, h)));
    }
    this.foldOf = new Int32Array(this.n);
    for (let i = 0; i < this.n; i++) this.foldOf[i] = Math.min(this.F - 1, Math.floor((i * this.F) / this.n));
    this.gram = [];
    this.xty = [];
    for (let f = 0; f < this.F; f++) {
      this.gram.push(new Float64Array(this.p * this.p));
      this.xty.push(new Float64Array(this.p));
    }
    for (let j = 0; j < this.p; j++) this.refreshColumn(j);
    this.lambda = new Float64Array(this.p);
    this.priorMean = new Float64Array(this.p);
    // residual variance from an unpenalized-by-priors fit at the starting point
    this.sigma2 = 1;
    this.updatePenalties(false);
    const sol = this.solve(-1);
    let sse = 0;
    for (let i = 0; i < this.n; i++) sse += (this.y[i] - this.predictRow(sol, i)) ** 2;
    this.sigma2 = sse / Math.max(1, this.n - this.p);
    this.updatePenalties(true);
  }

  private pick(full: ArrayLike<number>): Float64Array {
    const out = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) out[i] = full[this.rows[i]];
    return out;
  }

  private refreshColumn(j: number): void {
    const p = this.p;
    const cj = this.cols[j];
    for (let f = 0; f < this.F; f++) {
      const G = this.gram[f];
      for (let k = 0; k < p; k++) G[j * p + k] = 0;
      this.xty[f][j] = 0;
    }
    for (let i = 0; i < this.n; i++) {
      const f = this.foldOf[i];
      const G = this.gram[f];
      const v = cj[i];
      if (v === 0) continue;
      for (let k = 0; k < p; k++) G[j * p + k] += v * this.cols[k][i];
      this.xty[f][j] += v * this.y[i];
    }
    for (let f = 0; f < this.F; f++) {
      const G = this.gram[f];
      for (let k = 0; k < p; k++) G[k * p + j] = G[j * p + k];
    }
  }

  /** Set hyperparameters for channel c and update the regression state. */
  setHyper(c: number, h: Hyper): void {
    this.hyper[c] = { ...h };
    this.cols[this.q + c] = this.pick(this.cache.transformed(c, h));
    this.refreshColumn(this.q + c);
    this.updatePenaltyFor(c);
  }

  /** Effective test exposure H: holdout share x transformed media summed over the test window. */
  testExposure(test: LiftTest, h: Hyper): number {
    return modelTestExposure(this.cache, test, h);
  }

  private updatePenalties(withPriors: boolean): void {
    const n = this.n;
    for (let j = 0; j < this.p; j++) {
      this.lambda[j] = EPS_RIDGE * n;
      this.priorMean[j] = 0;
    }
    for (let c = 0; c < this.C; c++) this.updatePenaltyFor(c, withPriors);
  }

  private updatePenaltyFor(c: number, withPriors = true): void {
    const j = this.q + c;
    let prec = 0;
    let wsum = 0;
    for (const test of withPriors ? this.liftTests : []) {
      if (test.channel !== c) continue;
      const H = this.testExposure(test, this.hyper[c]);
      if (H <= 0) continue;
      const b0 = test.incremental / H;
      const sd = (test.hi - test.lo) / (Z90_WIDTH * H);
      const lam = this.sigma2 / (sd * sd);
      prec += lam;
      wsum += lam * b0;
    }
    const col = this.cols[j];
    let m = 0;
    for (let i = 0; i < this.n; i++) m += col[i];
    m /= this.n;
    this.lambda[j] = EPS_RIDGE * this.n + CONTRIB_RIDGE * this.n * m * m + prec;
    this.priorMean[j] = prec > 0 ? wsum / prec : 0;
  }

  /** Penalty vectors (for the Python oracle fixture). */
  penalties(): { lambda: Float64Array; priorMean: Float64Array } {
    return { lambda: Float64Array.from(this.lambda), priorMean: Float64Array.from(this.priorMean) };
  }

  /** Solve with fold `holdout` excluded (-1 = use all rows). */
  solve(holdout: number): CoefSolution {
    const p = this.p;
    const A = new Float64Array(p * p);
    const rhs = new Float64Array(p);
    for (let f = 0; f < this.F; f++) {
      if (f === holdout) continue;
      const G = this.gram[f];
      for (let k = 0; k < p * p; k++) A[k] += G[k];
      const b = this.xty[f];
      for (let k = 0; k < p; k++) rhs[k] += b[k];
    }
    for (let j = 0; j < p; j++) {
      A[j * p + j] += this.lambda[j];
      rhs[j] += this.lambda[j] * this.priorMean[j];
    }
    const nonneg = Array.from({ length: p }, (_, j) => j >= this.q);
    const coef = boundedQP(A, p, rhs, nonneg);
    return { base: coef.slice(0, this.q), beta: coef.slice(this.q) };
  }

  predictRow(sol: CoefSolution, i: number): number {
    let v = 0;
    for (let j = 0; j < this.q; j++) v += sol.base[j] * this.cols[j][i];
    for (let c = 0; c < this.C; c++) v += sol.beta[c] * this.cols[this.q + c][i];
    return v;
  }

  /** Blocked cross-validation MAPE across folds. */
  holdoutMape(): number {
    if (this.F < 2) return 0;
    let err = 0;
    let cnt = 0;
    for (let f = 0; f < this.F; f++) {
      const sol = this.solve(f);
      for (let i = 0; i < this.n; i++) {
        if (this.foldOf[i] !== f) continue;
        err += Math.abs(this.y[i] - this.predictRow(sol, i)) / Math.abs(this.y[i]);
        cnt++;
      }
    }
    return err / cnt;
  }

  /**
   * Lift-calibration error in holdout-error units: mean squared gap between
   * the model-implied and measured lift, in the readout's standard errors,
   * times the holdout MAPE. A gap within the test's own noise costs little;
   * a gap of two standard errors costs twice the holdout error.
   */
  calibrationError(sol: CoefSolution, mape: number): number {
    if (this.liftTests.length === 0) return 0;
    let z2 = 0;
    for (const test of this.liftTests) {
      const pred = sol.beta[test.channel] * this.testExposure(test, this.hyper[test.channel]);
      const se = Math.max((test.hi - test.lo) / Z90_WIDTH, 1e-9);
      z2 += ((pred - test.incremental) / se) ** 2;
    }
    return mape * (z2 / this.liftTests.length);
  }

  score(): { score: number; mape: number; cal: number; sol: CoefSolution } {
    const mape = this.holdoutMape();
    const sol = this.solve(-1);
    const cal = this.calibrationError(sol, mape);
    return { score: mape + CAL_WEIGHT * cal, mape, cal, sol };
  }
}

/**
 * Model-implied exposure of a geo holdout, H: the held-out share times the drop
 * in transformed media while spend is zero there, read through the cooldown
 * weeks (carryover from before the test keeps running in held-out geos).
 * The implied lift is beta * H.
 */
export function modelTestExposure(cache: TransformCache, test: LiftTest, h: Hyper): number {
  const x = cache.transformed(test.channel, h);
  const spend = cache.spend(test.channel);
  const K = cache.K(test.channel, h);
  const stop = Math.min(spend.length, test.end + test.cooldown);
  let carry = test.start > 0 ? cache.adstocked(test.channel, h.theta)[test.start - 1] : 0;
  let s = 0;
  for (let t = test.start; t < stop; t++) {
    carry = (t < test.end ? 0 : spend[t]) + h.theta * carry;
    s += x[t] - hill(carry, K, h.s);
  }
  return test.holdout * s;
}

/**
 * Plausibility bound on the search space: at its median adstocked spend a
 * channel must be between 10% and 90% saturated, i.e. 1 / (1 + kMult^s) in
 * [0.1, 0.9]. Without it, a near-saturated setting turns a channel into a
 * constant that trades off freely against the intercept.
 */
export function plausibleHyper(h: Hyper): boolean {
  const atMedian = 1 / (1 + Math.pow(h.kMult, h.s));
  return atMedian >= 0.1 && atMedian <= 0.9;
}

export function gridCandidates(grid: Grid): Hyper[] {
  const out: Hyper[] = [];
  for (const theta of grid.theta) for (const kMult of grid.kMult) for (const s of grid.s) out.push({ theta, kMult, s });
  return out.filter(plausibleHyper);
}

/**
 * Neighbors of h on the full grid for live re-tuning: h itself plus one step
 * along each axis (theta, K multiple, shape), not the full 3x3x3 cube.
 */
export function localCandidates(h: Hyper, grid: Grid = FULL_GRID): Hyper[] {
  const steps = (vals: number[], v: number) => {
    let bi = 0;
    for (let i = 1; i < vals.length; i++) if (Math.abs(vals[i] - v) < Math.abs(vals[bi] - v)) bi = i;
    return [vals[bi - 1], vals[bi], vals[bi + 1]].filter((x) => x !== undefined);
  };
  const out: Hyper[] = [h];
  for (const theta of steps(grid.theta, h.theta)) out.push({ ...h, theta });
  for (const kMult of steps(grid.kMult, h.kMult)) out.push({ ...h, kMult });
  for (const s of steps(grid.s, h.s)) out.push({ ...h, s });
  const seen = new Set<string>();
  return out.filter((c) => {
    const k = `${c.theta}|${c.kMult}|${c.s}`;
    if (seen.has(k) || !plausibleHyper(c)) return false;
    seen.add(k);
    return true;
  });
}

export interface TuneOptions {
  /** Candidate generator per channel given its current hyperparameters. */
  candidates: (c: number, current: Hyper) => Hyper[];
  cycles: number;
}

/** Coordinate-wise hyperparameter search: one channel at a time, `cycles` passes. */
export function tune(ctx: FitContext, opts: TuneOptions) {
  let best = ctx.score();
  for (let cycle = 0; cycle < opts.cycles; cycle++) {
    let improved = false;
    for (let c = 0; c < ctx.C; c++) {
      let bestH = { ...ctx.hyper[c] };
      for (const h of opts.candidates(c, bestH)) {
        if (h.theta === bestH.theta && h.kMult === bestH.kMult && h.s === bestH.s) continue;
        ctx.setHyper(c, h);
        const sc = ctx.score();
        if (sc.score < best.score - 1e-12) {
          best = sc;
          bestH = { ...h };
          improved = true;
        }
      }
      ctx.setHyper(c, bestH);
    }
    if (!improved) break;
  }
  return best;
}

export interface ChannelEstimate {
  hyper: Hyper;
  response: ResponseParams;
  /** Contribution over the full period (sum of beta * transformed media). */
  contribution: number;
  roas: number;
  /** Marginal revenue per extra dollar of weekly spend, at current weekly spend. */
  mroas: number;
}

export interface ModelEstimate {
  channels: ChannelEstimate[];
  base: Float64Array;
  mape: number;
  cal: number;
}

/** Weekly spend reference level: mean of the last 13 weeks. */
export function currentWeeklySpend(ds: Dataset, window = 13): number[] {
  return ds.spend.map((x) => {
    let s = 0;
    for (let t = ds.weeks - window; t < ds.weeks; t++) s += x[t];
    return s / window;
  });
}

export function summarize(ctx: FitContext, sol: CoefSolution, mape: number, cal: number): ModelEstimate {
  const ds = ctx.ds;
  const x0 = currentWeeklySpend(ds);
  const channels: ChannelEstimate[] = [];
  for (let c = 0; c < ctx.C; c++) {
    const h = ctx.hyper[c];
    const K = ctx.cache.K(c, h);
    const xt = ctx.cache.transformed(c, h);
    let tot = 0;
    for (let t = 0; t < ds.weeks; t++) tot += xt[t];
    let spend = 0;
    for (let t = 0; t < ds.weeks; t++) spend += ds.spend[c][t];
    const response: ResponseParams = { beta: sol.beta[c], theta: h.theta, K, s: h.s };
    const contribution = sol.beta[c] * tot;
    channels.push({
      hyper: { ...h },
      response,
      contribution,
      roas: spend > 0 ? contribution / spend : 0,
      mroas: marginalResponse(response, x0[c]),
    });
  }
  return { channels, base: sol.base, mape, cal };
}

/** Steady-state weekly revenue from weekly spend x. */
export function weeklyResponse(r: ResponseParams, x: number): number {
  return r.beta * hill(x / (1 - r.theta), r.K, r.s);
}

/** Numerical derivative of the weekly response (central difference). */
export function marginalResponse(r: ResponseParams, x: number): number {
  const h = Math.max(1e-6, x * 1e-4);
  const lo = Math.max(0, x - h);
  return (weeklyResponse(r, x + h) - weeklyResponse(r, lo)) / (x + h - lo);
}

export interface FitConfig {
  grid: 'full' | 'coarse' | 'local';
  cycles: number;
  folds: number;
}

export const POINT_FIT: FitConfig = { grid: 'full', cycles: 2, folds: 3 };

/** Fit the model on (optionally resampled) rows and return the summarized estimate. */
export function fitModel(
  ds: Dataset,
  cache: TransformCache,
  liftTests: LiftTest[],
  config: FitConfig,
  start?: Hyper[],
  rows?: Int32Array,
): { estimate: ModelEstimate; ctx: FitContext } {
  const ctx = new FitContext(ds, cache, { folds: config.folds, rows, liftTests }, start);
  const fullCands = gridCandidates(FULL_GRID);
  const coarseCands = gridCandidates(COARSE_GRID);
  const candidates =
    config.grid === 'full'
      ? () => fullCands
      : config.grid === 'coarse'
        ? () => coarseCands
        : (_c: number, cur: Hyper) => localCandidates(cur);
  const best = tune(ctx, { candidates, cycles: config.cycles });
  return { estimate: summarize(ctx, best.sol, best.mape, best.cal), ctx };
}
