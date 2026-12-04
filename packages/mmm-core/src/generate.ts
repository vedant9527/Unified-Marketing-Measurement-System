import { Rng } from './rng.ts';
import { mean, median } from './stats.ts';
import {
  geometricAdstock,
  geometricSteadyState,
  hill,
  logisticSat,
  weibullAdstock,
  weibullWeights,
} from './transforms.ts';
import type { Channel, Dataset, LiftTest } from './types.ts';

export type ScenarioId = 'clean-room' | 'brand-harvest' | 'slow-burn' | 'twins' | 'demand-mirage';

export const SCENARIO_IDS: ScenarioId[] = ['clean-room', 'brand-harvest', 'slow-burn', 'twins', 'demand-mirage'];

export const CHANNELS: Channel[] = [
  { id: 'tv', name: 'TV', kind: 'offline' },
  { id: 'radio', name: 'Radio', kind: 'offline' },
  { id: 'print', name: 'Print', kind: 'offline' },
  { id: 'search', name: 'Search', kind: 'digital' },
  { id: 'social', name: 'Social', kind: 'digital' },
  { id: 'display', name: 'Display', kind: 'digital' },
];
const TV = 0;
const RADIO = 1;
const SEARCH = 3;

/** Simulated steady-state weekly response for one channel (the answer key's curve). */
export type TrueResponse =
  | { form: 'hill'; beta: number; theta: number; K: number; s: number }
  | { form: 'logistic'; beta: number; lambda: number };

export function trueWeeklyResponse(r: TrueResponse, x: number): number {
  if (r.form === 'hill') return r.beta * hill(geometricSteadyState(x, r.theta), r.K, r.s);
  return r.beta * logisticSat(x, r.lambda);
}

export function trueMarginal(r: TrueResponse, x: number): number {
  const h = Math.max(1e-6, x * 1e-4);
  const lo = Math.max(0, x - h);
  return (trueWeeklyResponse(r, x + h) - trueWeeklyResponse(r, lo)) / (x + h - lo);
}

export interface Truth {
  /** Simulated revenue from each channel over the full period (counterfactual difference). */
  contribution: number[];
  roas: number[];
  mroas: number[];
  weeklyEffect: Float64Array[];
  response: TrueResponse[];
}

export interface Scenario {
  id: ScenarioId;
  name: string;
  blurb: string;
  /** Ways this world differs from what the model assumes. */
  flaws: string[];
  seed: number;
  data: Dataset;
  truth: Truth;
  liftTests: LiftTest[];
  /** What each platform or vendor reports as its revenue over the full period. */
  platformReported: number[];
  /** Revenue credited to each channel by last-click rules over the full period. */
  lastClick: number[];
  /** Noise-free value of each lift test (answer key only). */
  liftTruth: number[];
}

interface ScenarioSpec {
  name: string;
  blurb: string;
  flaws: string[];
  modelForm: boolean;
  slowTv: boolean;
  twins: boolean;
  hiddenDemand: boolean;
  harvest: number[];
  tests: number[];
}

const MISSPEC_FLAWS = [
  'Carryover follows a Weibull curve, not the geometric decay the model assumes',
  'Saturation is logistic, not Hill',
  'Seasonality and holidays multiply revenue instead of adding to it',
  'Channel returns drift 20% over the two years',
  'Weekly noise is autocorrelated and heavy-tailed',
  'Baseline revenue jumps at week 60',
];

const SPECS: Record<ScenarioId, ScenarioSpec> = {
  'clean-room': {
    name: 'Clean Room',
    blurb: 'The simulated world follows the model’s own assumptions. A sanity check: the model should land on the answer key here.',
    flaws: ['None. This world is built exactly the way the model assumes'],
    modelForm: true,
    slowTv: false,
    twins: false,
    hiddenDemand: false,
    harvest: [0, 0, 0, 0.008, 0.002, 0.001],
    tests: [TV],
  },
  'brand-harvest': {
    name: 'Brand Harvest',
    blurb: 'Brand search ads collect sales from people who were already looking for the brand. Platforms count those sales; the answer key does not.',
    flaws: MISSPEC_FLAWS,
    modelForm: false,
    slowTv: false,
    twins: false,
    hiddenDemand: false,
    harvest: [0, 0, 0, 0.04, 0.006, 0.002],
    tests: [SEARCH],
  },
  'slow-burn': {
    name: 'Slow Burn',
    blurb: 'TV builds slowly and peaks about three weeks after airing. Last-click gives it nothing.',
    flaws: [...MISSPEC_FLAWS, 'TV’s effect peaks in week three, a shape geometric decay cannot draw'],
    modelForm: false,
    slowTv: true,
    twins: false,
    hiddenDemand: false,
    harvest: [0, 0, 0, 0.01, 0.003, 0.001],
    tests: [TV],
  },
  twins: {
    name: 'Twins',
    blurb: 'TV and Radio are always bought together, so the data cannot tell them apart until one is tested on its own.',
    flaws: [...MISSPEC_FLAWS, 'TV and Radio spend move together (correlation about 0.9)'],
    modelForm: false,
    slowTv: false,
    twins: true,
    hiddenDemand: false,
    harvest: [0, 0, 0, 0.01, 0.003, 0.001],
    tests: [TV],
  },
  'demand-mirage': {
    name: 'Demand Mirage',
    blurb: 'A hidden surge in demand raises both search spend and sales. The model mistakes the surge for search ads working, and is confidently wrong until a search lift test corrects it.',
    flaws: [...MISSPEC_FLAWS, 'Hidden demand drives both search spend and revenue, and the model cannot see it'],
    modelForm: false,
    slowTv: false,
    twins: false,
    hiddenDemand: true,
    harvest: [0, 0, 0, 0.012, 0.003, 0.001],
    tests: [SEARCH],
  },
};

export const WEEKS = 104;
const BASE_REVENUE = 150_000;
/** Target average weekly simulated revenue from each channel. */
const TARGET_EFFECT = [7500, 1500, 650, 5600, 5000, 1200];
/** Saturation scale as a multiple of mean nonzero adstock (lower = more saturated). */
const SAT_SCALE = [1.25, 1.0, 0.67, 0.5, 2.0, 0.5];
/** Weibull carryover (shape, scale in weeks). */
const WEIBULL = [
  [1.0, 3.0],
  [1.0, 2.0],
  [1.0, 2.5],
  [1.0, 0.6],
  [1.0, 1.2],
  [1.0, 1.0],
];
/** Clean Room parameters, in the model's own form and on its grid. */
export const CLEAN_HYPER = [
  { theta: 0.6, kMult: 1.0, s: 1.8 },
  { theta: 0.45, kMult: 0.7, s: 1.2 },
  { theta: 0.3, kMult: 1.0, s: 1.2 },
  { theta: 0.15, kMult: 0.35, s: 1.8 },
  { theta: 0.3, kMult: 1.5, s: 1.2 },
  { theta: 0.15, kMult: 0.5, s: 1.8 },
];
const DRIFT = [0.2, -0.2, 0.2, -0.2, 0.2, -0.2];
/** Platform and vendor self-reporting inflation over the simulated revenue. */
const REPORT_INFLATION = [1.35, 1.5, 1.6, 1.1, 1.45, 1.9];
/** Relative chance a channel's click is the last one before purchase. */
const LAST_TOUCH = [0, 0, 0, 1.0, 0.25, 0.08];
const TRACKED_SHARE = 0.1;
export const TV_TEST = { start: 80, end: 86 };
export const SEARCH_TEST = { start: 88, end: 94 };
export const HOLDOUT = 0.2;
/** Weeks after the dark period still counted in the readout (carryover tail). */
export const COOLDOWN = 4;
export const LIFT_SE = 0.25;

function lognormal(rng: Rng, sd: number): number {
  return Math.exp(sd * rng.normal() - (sd * sd) / 2);
}

function ar1(rng: Rng, T: number, rho: number, sd: number): Float64Array {
  const out = new Float64Array(T);
  const innov = sd * Math.sqrt(1 - rho * rho);
  out[0] = sd * rng.normal();
  for (let t = 1; t < T; t++) out[t] = rho * out[t - 1] + innov * rng.normal();
  return out;
}

function standardize(x: Float64Array): Float64Array {
  const m = mean(x);
  let v = 0;
  for (let i = 0; i < x.length; i++) v += (x[i] - m) ** 2;
  const sd = Math.sqrt(v / (x.length - 1)) || 1;
  return x.map((xi) => (xi - m) / sd);
}

function isHoliday(t: number): boolean {
  const w = t % 52;
  return w === 46 || w === 47 || w === 51;
}

export function generateScenario(id: ScenarioId, seed: number): Scenario {
  const spec = SPECS[id];
  const T = WEEKS;
  const rng = new Rng(seed * 7919 + SCENARIO_IDS.indexOf(id) * 104729);
  const C = CHANNELS.length;

  // --- demand, seasonality, controls
  const season = new Float64Array(T);
  const holidays = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    season[t] = 0.1 * Math.sin((2 * Math.PI * t) / 52.18) + 0.04 * Math.cos((4 * Math.PI * t) / 52.18);
    holidays[t] = isHoliday(t) ? 1 : 0;
  }
  const demand = spec.hiddenDemand ? ar1(rng, T, 0.85, 0.12) : new Float64Array(T);
  const price = standardize(ar1(rng, T, 0.7, 1));

  // --- spend
  const spend = Array.from({ length: C }, () => new Float64Array(T));
  // TV in flights, always on air around its test window
  {
    let t = 0;
    let on = true;
    while (t < T) {
      const len = on ? 4 + rng.int(3) : 2 + rng.int(3);
      const level = 8200 * lognormal(rng, 0.15);
      for (let k = 0; k < len && t < T; k++, t++) spend[TV][t] = on ? level * lognormal(rng, 0.08) : 0;
      on = !on;
    }
    const lvl = 8200 * lognormal(rng, 0.1);
    for (let u = TV_TEST.start - 2; u < TV_TEST.end; u++) if (spend[TV][u] === 0) spend[TV][u] = lvl * lognormal(rng, 0.08);
  }
  const phase = rng.uniform() * 2 * Math.PI;
  for (let t = 0; t < T; t++) {
    if (spec.twins) {
      spend[RADIO][t] = spend[TV][t] > 0 ? 0.3 * spend[TV][t] * lognormal(rng, 0.3) : 150 * lognormal(rng, 0.5);
    } else {
      spend[RADIO][t] = 1500 * (1 + 0.35 * Math.sin((2 * Math.PI * t) / 26 + phase)) * lognormal(rng, 0.25);
    }
    spend[2][t] = (t % 4 === 0 ? 1700 : 650) * lognormal(rng, 0.2);
    const seasonalSearch = Math.pow(1 + season[t] + 0.15 * holidays[t], 1.2);
    spend[SEARCH][t] = 3500 * seasonalSearch * lognormal(rng, 0.3) * (spec.hiddenDemand ? Math.exp(3 * demand[t]) : 1);
    spend[5][t] = 1500 * lognormal(rng, 0.45);
  }
  {
    let logS = Math.log(2500);
    for (let t = 0; t < T; t++) {
      logS = Math.log(2500) + 0.8 * (logS - Math.log(2500)) + 0.25 * rng.normal();
      spend[4][t] = Math.exp(logS);
    }
  }

  // budget pauses: each digital channel dips to a quarter of its level twice
  for (const c of [SEARCH, 4, 5]) {
    for (let k = 0; k < 2; k++) {
      const at = 8 + rng.int(T - 30);
      const len = 2 + rng.int(2);
      for (let t = at; t < at + len; t++) spend[c][t] *= 0.25;
    }
  }

  // --- simulated channel effects
  const weeklyEffect: Float64Array[] = [];
  const response: TrueResponse[] = [];
  const effectFns: ((x: Float64Array) => Float64Array)[] = [];
  const multiplier = new Float64Array(T);
  for (let t = 0; t < T; t++) multiplier[t] = spec.modelForm ? 1 : (1 + season[t]) * (1 + 0.2 * holidays[t]);

  for (let c = 0; c < C; c++) {
    if (spec.modelForm) {
      const h = CLEAN_HYPER[c];
      const a = geometricAdstock(spend[c], h.theta);
      const K = h.kMult * median(Array.from(a).filter((v) => v > 0));
      const shape = (x: Float64Array) => {
        const ax = geometricAdstock(x, h.theta);
        return ax.map((v) => hill(v, K, h.s));
      };
      const beta = TARGET_EFFECT[c] / mean(shape(spend[c]));
      effectFns.push((x) => shape(x).map((v) => beta * v));
      response.push({ form: 'hill', beta, theta: h.theta, K, s: h.s });
    } else {
      const [k, sc] = c === TV && spec.slowTv ? [2.5, 4.5] : WEIBULL[c];
      const w = weibullWeights(k, sc, 13);
      const a = weibullAdstock(spend[c], w);
      const lambda = SAT_SCALE[c] * mean(Array.from(a).filter((v) => v > 0));
      const drift = (t: number) => 1 + DRIFT[c] * (t / (T - 1) - 0.5);
      const shape = (x: Float64Array) => weibullAdstock(x, w).map((v) => logisticSat(v, lambda));
      const sat = shape(spend[c]);
      let avg = 0;
      for (let t = 0; t < T; t++) avg += multiplier[t] * drift(t) * sat[t];
      avg /= T;
      const beta = TARGET_EFFECT[c] / avg;
      effectFns.push((x) => shape(x).map((v, t) => beta * drift(t) * multiplier[t] * v));
      // steady state for the next weeks: recent return level, average yearly multiplier
      let d13 = 0;
      for (let t = T - 13; t < T; t++) d13 += drift(t);
      let m52 = 0;
      for (let t = T - 52; t < T; t++) m52 += multiplier[t];
      response.push({ form: 'logistic', beta: (beta * d13 * m52) / (13 * 52), lambda });
    }
    weeklyEffect.push(effectFns[c](spend[c]));
  }

  // --- revenue
  const noise = new Float64Array(T);
  const sigma = 0.015 * BASE_REVENUE;
  if (spec.modelForm) {
    for (let t = 0; t < T; t++) noise[t] = sigma * rng.normal();
  } else {
    let e = 0;
    for (let t = 0; t < T; t++) {
      e = 0.4 * e + Math.sqrt(1 - 0.16) * sigma * rng.studentT(5);
      noise[t] = e;
    }
  }
  const revenue = new Float64Array(T);
  const baseline = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const trend = BASE_REVENUE * (1 + 0.12 * (t / (T - 1)));
    const priceEffect = -0.03 * BASE_REVENUE * price[t];
    let media = 0;
    for (let c = 0; c < C; c++) media += weeklyEffect[c][t];
    if (spec.modelForm) {
      baseline[t] = trend + priceEffect + BASE_REVENUE * season[t] + 0.2 * BASE_REVENUE * holidays[t];
      revenue[t] = baseline[t] + media + noise[t];
    } else {
      const shift = t >= 60 ? 0.05 * BASE_REVENUE : 0;
      baseline[t] = multiplier[t] * ((trend + priceEffect + shift) * (1 + demand[t]));
      revenue[t] = baseline[t] + media + noise[t];
    }
  }

  // --- answer key summaries
  const x0 = spend.map((x) => mean(x.subarray(T - 13)));
  const totalSpend = spend.map((x) => x.reduce((s, v) => s + v, 0));
  const contribution = weeklyEffect.map((e) => e.reduce((s, v) => s + v, 0));
  const truth: Truth = {
    contribution,
    roas: contribution.map((v, c) => v / totalSpend[c]),
    mroas: response.map((r, c) => trueMarginal(r, x0[c])),
    weeklyEffect,
    response,
  };

  // --- lift tests: the held-out geos lose the drop in effect during the window
  const liftTruth: number[] = [];
  const liftTests: LiftTest[] = spec.tests.map((c) => {
    const win = c === TV ? TV_TEST : SEARCH_TEST;
    const dark = Float64Array.from(spend[c]);
    for (let t = win.start; t < win.end; t++) dark[t] = 0;
    const eDark = effectFns[c](dark);
    let lost = 0;
    for (let t = win.start; t < Math.min(T, win.end + COOLDOWN); t++) lost += weeklyEffect[c][t] - eDark[t];
    const trueLift = HOLDOUT * lost;
    liftTruth.push(trueLift);
    const measured = trueLift * (1 + LIFT_SE * rng.normal());
    // the readout's error bar comes from the test design, not from the noisy reading
    const se = LIFT_SE * Math.abs(trueLift);
    return { channel: c, start: win.start, end: win.end, cooldown: COOLDOWN, holdout: HOLDOUT, incremental: measured, lo: measured - 1.645 * se, hi: measured + 1.645 * se };
  });

  // --- what platforms and last-click report
  const baseTotal = baseline.reduce((s, v) => s + v, 0);
  const platformReported = contribution.map(
    (v, c) => (REPORT_INFLATION[c] * v + spec.harvest[c] * baseTotal) * lognormal(rng, 0.05),
  );
  const lastClick = new Array<number>(C).fill(0);
  for (let t = 0; t < T; t++) {
    let wsum = 0;
    for (let c = 0; c < C; c++) wsum += spend[c][t] * LAST_TOUCH[c];
    if (wsum <= 0) continue;
    for (let c = 0; c < C; c++) lastClick[c] += (TRACKED_SHARE * revenue[t] * spend[c][t] * LAST_TOUCH[c]) / wsum;
  }

  const data: Dataset = {
    channels: CHANNELS,
    weeks: T,
    startDate: '2024-01-01',
    spend,
    revenue,
    controls: [price],
    controlNames: ['ctrl_price'],
    holidays,
  };
  return { id, name: spec.name, blurb: spec.blurb, flaws: spec.flaws, seed, data, truth, liftTests, platformReported, lastClick, liftTruth };
}
