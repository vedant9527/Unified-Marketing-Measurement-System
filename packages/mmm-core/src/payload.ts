import { BUILD_ANALYSIS, recovery, type FitAnalysis, type ScenarioAnalysis } from './analyze.ts';
import { trueWeeklyResponse } from './generate.ts';
import { RESULTS_SCHEMA_VERSION, type FitResult, type Results, type ScenarioResult, type StoryResult } from './schema.ts';
import { sig, type Interval } from './stats.ts';
import { DEFAULT_VOI } from './voi.ts';

export const ENGINE_VERSION = '0.1.0';
export const STORY_SCENARIO = 'brand-harvest';

const iv = (i: Interval) => ({ p05: i.p05, p25: i.p25, p50: i.p50, p75: i.p75, p95: i.p95 });

function fitResult(a: ScenarioAnalysis, f: FitAnalysis): FitResult {
  const ids = a.scenario.data.channels.map((c) => c.id);
  const rec = recovery(a.scenario, f);
  return {
    holdoutMape: f.point.mape,
    hyper: f.point.channels.map((c) => ({ ...c.hyper })),
    contribution: f.intervals.map((i) => iv(i.contribution)),
    roas: f.intervals.map((i) => iv(i.roas)),
    mroas: f.intervals.map((i) => iv(i.mroas)),
    digitalContribution: iv(f.digitalContribution),
    recommended: f.recommended,
    bounds: { lo: f.bounds.lo, hi: f.bounds.hi, total: f.bounds.total },
    move: { delta: iv(f.move.delta), deltaPct: iv(f.move.deltaPct), pLift: f.move.pLift },
    tests: f.tests.map((t) => ({ ...t, channel: ids[t.channel] })),
    curves: f.curves.map((c) => ({ x: c.x, p05: c.p05, p50: c.p50, p95: c.p95 })),
    cannotSeparate: f.cannotSeparate.map(([x, y]) => [ids[x], ids[y]] as [string, string]),
    recovery: rec,
  };
}

export function scenarioResult(a: ScenarioAnalysis): ScenarioResult {
  const s = a.scenario;
  const ds = s.data;
  const ids = ds.channels.map((c) => c.id);
  const totalSpend = ds.spend.map((x) => x.reduce((p, v) => p + v, 0));
  return {
    id: s.id,
    name: s.name,
    blurb: s.blurb,
    flaws: s.flaws,
    seed: s.seed,
    weeks: ds.weeks,
    startDate: ds.startDate,
    channels: ds.channels.map((c) => ({ ...c })),
    spend: { total: totalSpend, weekly: a.calibrated.x0 },
    revenueTotal: ds.revenue.reduce((p, v) => p + v, 0),
    liftTests: s.liftTests.map((t, k) => ({
      channel: ids[t.channel],
      start: t.start,
      end: t.end,
      cooldown: t.cooldown,
      holdout: t.holdout,
      measured: t.incremental,
      lo: t.lo,
      hi: t.hi,
      truth: s.liftTruth[k],
    })),
    truth: {
      contribution: s.truth.contribution,
      roas: s.truth.roas,
      mroas: s.truth.mroas,
      curves: a.calibrated.curves.map((band, c) => band.x.map((x) => trueWeeklyResponse(s.truth.response[c], x))),
    },
    methods: {
      platform: { contribution: s.platformReported, roas: s.platformReported.map((v, c) => v / totalSpend[c]) },
      lastClick: { contribution: s.lastClick, roas: s.lastClick.map((v, c) => v / totalSpend[c]) },
    },
    fits: { uncalibrated: fitResult(a, a.uncalibrated), calibrated: fitResult(a, a.calibrated) },
    trueMove: a.trueMove,
  };
}

/** Coverage-run facts the story needs (share of seeds where each channel's test beat its cost). */
export interface StoryGate {
  testBeatsCost: Record<string, number>;
}

export const CONFOUNDED_SCENARIO = 'demand-mirage';

function methodsFor(r: ScenarioResult, ch: string) {
  const i = r.channels.findIndex((c) => c.id === ch);
  return {
    platform: r.methods.platform.roas[i],
    lastClick: r.methods.lastClick.roas[i],
    mmm: r.fits.uncalibrated.roas[i],
    mmmCalibrated: r.fits.calibrated.roas[i],
    truth: r.truth.roas[i],
  };
}

export function storyResult(r: ScenarioResult, gate?: StoryGate, confounded?: ScenarioResult): StoryResult {
  const digital = r.channels.map((c, i) => (c.kind === 'digital' ? i : -1)).filter((i) => i >= 0);
  const cal = r.fits.calibrated;
  // card 2 measures the channel the story scenario's lift test covered
  const ch = r.liftTests[0]?.channel ?? 'search';
  const conf = confounded ?? r;
  const top = cal.tests[0];
  const share = top ? (gate?.testBeatsCost[top.channel] ?? 0) : 0;
  return {
    scenario: r.id,
    card1: {
      claimed: digital.reduce((s, c) => s + r.methods.platform.contribution[c], 0),
      truth: digital.reduce((s, c) => s + r.truth.contribution[c], 0),
      model: cal.digitalContribution,
    },
    card2: { channel: ch, ...methodsFor(r, ch), confounded: { scenario: conf.id, ...methodsFor(conf, ch) } },
    card3: {
      deltaPct: cal.move.deltaPct,
      pLift: cal.move.pLift,
      truePct: r.trueMove.calibratedPct,
      weeklyDelta: cal.move.delta,
      channels: r.channels.map((c) => ({ id: c.id, name: c.name })),
      current: r.spend.weekly,
      plan: cal.recommended,
      lo: cal.bounds.lo,
      hi: cal.bounds.hi,
    },
    card4: {
      channel: top?.channel ?? 'tv',
      cost: top?.cost ?? 0,
      evsi: top?.evsi ?? 0,
      evppi: top?.evppi ?? 0,
      widthNow: top?.widthNow ?? 0,
      widthAfter: top?.widthAfter ?? 0,
      showDollars: share >= 0.8,
      seedsBeatingCost: share,
      ranking: cal.tests.map((t) => ({
        channel: t.channel,
        name: r.channels.find((c) => c.id === t.channel)?.name ?? t.channel,
        widthNow: t.widthNow,
        widthAfter: t.widthAfter,
        cost: t.cost,
        evsi: t.evsi,
      })),
    },
  };
}

/** Round every number to 5 significant digits so the committed JSON is stable. */
export function roundDeep<T>(v: T): T {
  if (typeof v === 'number') return sig(v, 5) as T;
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v as ArrayLike<unknown>, (x) => roundDeep(x)) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = roundDeep(x);
    return out as T;
  }
  return v;
}

export function buildResults(analyses: ScenarioAnalysis[], gate?: StoryGate): Results {
  const scenarios = analyses.map(scenarioResult);
  const story = scenarios.find((s) => s.id === STORY_SCENARIO) ?? scenarios[0];
  return roundDeep({
    schemaVersion: RESULTS_SCHEMA_VERSION,
    engine: {
      version: ENGINE_VERSION,
      pointGrid: 'full',
      bootstrapGrid: BUILD_ANALYSIS.boot.fit.grid,
      draws: BUILD_ANALYSIS.boot.draws,
      blockLength: BUILD_ANALYSIS.boot.blockLength,
      folds: BUILD_ANALYSIS.boot.fit.folds,
      horizonWeeks: DEFAULT_VOI.horizonWeeks,
    },
    story: storyResult(story, gate, scenarios.find((s) => s.id === CONFOUNDED_SCENARIO)),
    scenarios,
  });
}

// ---------------------------------------------------------------------------
// Analyst packet: every number the AI analyst may cite, behind a {{key}}.

export type FactUnit = 'usd' | 'pct' | 'ratio' | 'share' | 'weeks';

export interface Fact {
  value: number;
  unit: FactUnit;
}

export interface Packet {
  scenario: string;
  calibrated: boolean;
  channels: { id: string; name: string }[];
  facts: Record<string, Fact>;
}

export function toPacket(r: ScenarioResult, calibrated = true, story?: StoryResult): Packet {
  const fit = calibrated ? r.fits.calibrated : r.fits.uncalibrated;
  const facts: Record<string, Fact> = {};
  const put = (k: string, value: number, unit: FactUnit) => {
    facts[k] = { value, unit };
  };
  put('holdout_error', fit.holdoutMape, 'share');
  put('model_digital_low', fit.digitalContribution.p05, 'usd');
  put('model_digital_mid', fit.digitalContribution.p50, 'usd');
  put('model_digital_high', fit.digitalContribution.p95, 'usd');
  const digital = r.channels.map((c, i) => (c.kind === 'digital' ? i : -1)).filter((i) => i >= 0);
  put('claimed_digital', digital.reduce((s, c) => s + r.methods.platform.contribution[c], 0), 'usd');
  put('answer_key_digital', digital.reduce((s, c) => s + r.truth.contribution[c], 0), 'usd');
  put('move_low', fit.move.deltaPct.p05, 'pct');
  put('move_mid', fit.move.deltaPct.p50, 'pct');
  put('move_high', fit.move.deltaPct.p95, 'pct');
  put('move_chance_up', fit.move.pLift, 'share');
  put('move_answer_key', calibrated ? r.trueMove.calibratedPct : r.trueMove.uncalibratedPct, 'pct');
  put('weeks', r.weeks, 'weeks');
  r.channels.forEach((ch, c) => {
    const k = ch.id;
    put(`${k}_roas_low`, fit.roas[c].p05, 'ratio');
    put(`${k}_roas_mid`, fit.roas[c].p50, 'ratio');
    put(`${k}_roas_high`, fit.roas[c].p95, 'ratio');
    put(`${k}_marginal_mid`, fit.mroas[c].p50, 'ratio');
    put(`${k}_roas_answer_key`, r.truth.roas[c], 'ratio');
    put(`${k}_roas_platform`, r.methods.platform.roas[c], 'ratio');
    put(`${k}_roas_last_click`, r.methods.lastClick.roas[c], 'ratio');
    put(`${k}_spend_now`, r.spend.weekly[c], 'usd');
    put(`${k}_spend_plan`, fit.recommended[c], 'usd');
    put(`${k}_shift`, r.spend.weekly[c] > 0 ? fit.recommended[c] / r.spend.weekly[c] - 1 : 0, 'pct');
  });
  for (const t of fit.tests) {
    put(`test_${t.channel}_cost`, t.cost, 'usd');
    put(`test_${t.channel}_value`, t.evsi, 'usd');
  }
  if (story && story.scenario === r.id) {
    put('top_test_cost', story.card4.cost, 'usd');
    if (story.card4.showDollars) put('top_test_value', story.card4.evsi, 'usd');
  }
  return { scenario: r.id, calibrated, channels: r.channels.map((c) => ({ id: c.id, name: c.name })), facts };
}

export function formatFact(f: Fact): string {
  const v = f.value;
  switch (f.unit) {
    case 'usd': {
      const a = Math.abs(v);
      const sign = v < 0 ? '−' : '';
      if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 2).replace(/\.?0+$/, '')}M`;
      if (a >= 1e3) return `${sign}$${Math.round(a / 1e3)}K`;
      return `${sign}$${Math.round(a)}`;
    }
    case 'pct': {
      const p = v * 100;
      const r = Math.abs(p) < 10 ? Math.round(p * 10) / 10 : Math.round(p);
      return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}%`;
    }
    case 'share':
      return `${Math.round(v * 100)}%`;
    case 'ratio':
      return v.toFixed(2);
    case 'weeks':
      return `${Math.round(v)}`;
  }
}
