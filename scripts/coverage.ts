/**
 * Recovery and interval coverage over many seeds, for every scenario.
 * Writes apps/web/public/data/coverage.json and docs/coverage.md.
 *   pnpm coverage                 (50 seeds x 100 draws, all cores)
 *   pnpm coverage --seeds 10 --draws 40
 * Coverage = share of (seed, channel) pairs whose simulated answer lies inside
 * the model's 90% range. It is reported as measured; nothing is tuned to it.
 */
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  analyzeScenario,
  BUILD_ANALYSIS,
  budgetBounds,
  generateScenario,
  median,
  recovery,
  SCENARIO_IDS,
  sig,
  trueWeeklyResponse,
  type ScenarioId,
} from '@overclaim/mmm-core';
import { COVERAGE_DOC, COVERAGE_PATH } from './paths.ts';

interface Task {
  id: ScenarioId;
  seed: number;
  draws: number;
}

interface SeedSummary {
  id: ScenarioId;
  seed: number;
  rec: { uncalibrated: number[][]; calibrated: number[][] };
  claimedOverTruth: number;
  digitalCovered: boolean;
  modelMovePct: number;
  trueMovePct: number;
  bestMovePct: number;
  searchUncalibratedExcludes: boolean;
  testBeatsCost: Record<string, boolean>;
  topTest: string;
}

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
}

/** Best weekly move under the answer key's own curves (same bounds), for "share of possible gain". */
function bestPossible(resp: Parameters<typeof trueWeeklyResponse>[0][], x0: number[]): number {
  const b = budgetBounds(x0);
  const x = b.lo.slice();
  let rem = b.total - x.reduce((s, v) => s + v, 0);
  const step = rem / 400;
  while (rem > 1e-9) {
    let best = -1;
    let gain = -Infinity;
    for (let c = 0; c < x.length; c++) {
      if (x[c] + step > b.hi[c] + 1e-9) continue;
      const g = trueWeeklyResponse(resp[c], x[c] + step) - trueWeeklyResponse(resp[c], x[c]);
      if (g > gain) {
        gain = g;
        best = c;
      }
    }
    if (best < 0) break;
    x[best] += step;
    rem -= step;
  }
  let before = 0;
  let after = 0;
  resp.forEach((r, c) => {
    before += trueWeeklyResponse(r, x0[c]);
    after += trueWeeklyResponse(r, x[c]);
  });
  return (after - before) / before;
}

function runTask({ id, seed, draws }: Task): SeedSummary {
  const s = generateScenario(id, seed);
  const a = analyzeScenario(s, { ...BUILD_ANALYSIS, boot: { ...BUILD_ANALYSIS.boot, draws }, seed });
  const bits = (r: ReturnType<typeof recovery>) => [r.contribution, r.roas, r.mroas].map((v) => v.map(Number));
  const digital = s.data.channels.map((c, i) => (c.kind === 'digital' ? i : -1)).filter((i) => i >= 0);
  const truthDigital = digital.reduce((p, c) => p + s.truth.contribution[c], 0);
  const claimed = digital.reduce((p, c) => p + s.platformReported[c], 0);
  const dc = a.calibrated.digitalContribution;
  const search = s.data.channels.findIndex((c) => c.id === 'search');
  const su = a.uncalibrated.intervals[search].roas;
  const ids = s.data.channels.map((c) => c.id);
  const testBeatsCost: Record<string, boolean> = {};
  for (const t of a.calibrated.tests) testBeatsCost[ids[t.channel]] = t.evsi > t.cost;
  return {
    id,
    seed,
    rec: { uncalibrated: bits(recovery(s, a.uncalibrated)), calibrated: bits(recovery(s, a.calibrated)) },
    claimedOverTruth: claimed / truthDigital,
    digitalCovered: truthDigital >= dc.p05 && truthDigital <= dc.p95,
    modelMovePct: a.calibrated.move.deltaPct.p50,
    trueMovePct: a.trueMove.calibratedPct,
    bestMovePct: bestPossible(s.truth.response, a.calibrated.x0),
    searchUncalibratedExcludes: s.truth.roas[search] < su.p05 || s.truth.roas[search] > su.p95,
    testBeatsCost,
    topTest: a.calibrated.tests[0] ? ids[a.calibrated.tests[0].channel] : '',
  };
}

if (process.argv.includes('--worker')) {
  process.on('message', (task: Task) => process.send!(runTask(task)));
} else {
  const seeds = arg('seeds', 50);
  const draws = arg('draws', 100);
  const workers = arg('workers', Math.max(1, availableParallelism() - 1));
  const tasks: Task[] = [];
  for (const id of SCENARIO_IDS) for (let seed = 1; seed <= seeds; seed++) tasks.push({ id, seed, draws });
  const results: SeedSummary[] = [];
  const t0 = performance.now();
  const self = fileURLToPath(import.meta.url);
  await new Promise<void>((resolve) => {
    let next = 0;
    let live = 0;
    const startWorker = () => {
      const child = fork(self, ['--worker'], { execArgv: ['--import', 'tsx'] });
      live++;
      const feed = () => {
        if (next < tasks.length) child.send(tasks[next++]);
        else {
          child.kill();
          if (--live === 0) resolve();
        }
      };
      child.on('message', (m: SeedSummary) => {
        results.push(m);
        if (results.length % 10 === 0)
          console.error(`${results.length}/${tasks.length}  ${((performance.now() - t0) / 1000).toFixed(0)}s`);
        feed();
      });
      feed();
    };
    for (let w = 0; w < Math.min(workers, tasks.length); w++) startWorker();
  });

  const rate = (xs: boolean[]) => xs.filter(Boolean).length / xs.length;
  const out: Record<string, unknown> = {};
  const md: string[] = [
    '# Coverage report',
    '',
    `Generated by \`pnpm coverage\`: ${seeds} seeds per scenario, ${draws} bootstrap draws per fit, hyperparameters re-tuned on every draw.`,
    'Coverage is the share of (seed, channel) pairs whose simulated answer falls inside the model’s 90% range. A well-sized 90% range covers about 90%.',
    '',
    '| Scenario | Fit | Contribution | ROAS | Marginal ROAS |',
    '|---|---|---|---|---|',
  ];
  const moveRows: string[] = [];
  for (const id of SCENARIO_IDS) {
    const rs = results.filter((r) => r.id === id).sort((a, b) => a.seed - b.seed);
    const cov = (fit: 'uncalibrated' | 'calibrated') => {
      const k = (m: number) => rate(rs.flatMap((r) => r.rec[fit][m].map(Boolean)));
      return { contribution: k(0), roas: k(1), mroas: k(2) };
    };
    const perChannel = (fit: 'uncalibrated' | 'calibrated') =>
      rs[0].rec[fit][1].map((_, c) => rate(rs.map((r) => Boolean(r.rec[fit][1][c]))));
    const channels = generateScenario(id, 1).data.channels.map((c) => c.id);
    const testBeatsCost: Record<string, number> = {};
    for (const ch of channels) {
      const xs = rs.filter((r) => ch in r.testBeatsCost).map((r) => r.testBeatsCost[ch]);
      if (xs.length) testBeatsCost[ch] = rate(xs);
    }
    // story seed: the most typical seed (closest to the medians of the headline metrics)
    const metrics = (r: SeedSummary) => [r.claimedOverTruth, r.trueMovePct, r.modelMovePct];
    const meds = [0, 1, 2].map((m) => median(rs.map((r) => metrics(r)[m])));
    const spread = [0, 1, 2].map((m) => median(rs.map((r) => Math.abs(metrics(r)[m] - meds[m]))) || 1);
    // Pick among seeds where the common outcome holds (the model's digital range and, with the lift test,
    // the tested channel's ROAS range both contain the answer key), so the story shows the typical case.
    const storyCh = generateScenario(id, 1).liftTests[0]?.channel;
    const chIdx = storyCh ?? -1;
    const typical = rs.filter((r) => r.digitalCovered && (chIdx < 0 || Boolean(r.rec.calibrated[1][chIdx])));
    const candidates = typical.length ? typical : rs;
    let storySeed = candidates[0].seed;
    let bestD = Infinity;
    for (const r of candidates) {
      const d = metrics(r).reduce((s, v, m) => s + ((v - meds[m]) / spread[m]) ** 2, 0);
      if (d < bestD) {
        bestD = d;
        storySeed = r.seed;
      }
    }
    const u = cov('uncalibrated');
    const c = cov('calibrated');
    const meanTrue = rs.reduce((s, r) => s + r.trueMovePct, 0) / rs.length;
    const meanBest = rs.reduce((s, r) => s + r.bestMovePct, 0) / rs.length;
    out[id] = {
      uncalibrated: u,
      calibrated: c,
      roasByChannel: { channels, uncalibrated: perChannel('uncalibrated'), calibrated: perChannel('calibrated') },
      digitalTotalCovered: rate(rs.map((r) => r.digitalCovered)),
      move: {
        trueGainShare: rate(rs.map((r) => r.trueMovePct > 0)),
        medianModelPct: median(rs.map((r) => r.modelMovePct)),
        medianTruePct: median(rs.map((r) => r.trueMovePct)),
        medianBestPct: median(rs.map((r) => r.bestMovePct)),
        capturedShare: meanBest > 0 ? meanTrue / meanBest : 0,
      },
      searchUncalibratedExcludes: rate(rs.map((r) => r.searchUncalibratedExcludes)),
      testBeatsCost,
      storySeed,
      storyPool: rate(rs.map((r) => typical.includes(r))),
    };
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    md.push(`| ${id} | uncalibrated | ${pct(u.contribution)} | ${pct(u.roas)} | ${pct(u.mroas)} |`);
    md.push(`| ${id} | with lift test | ${pct(c.contribution)} | ${pct(c.roas)} | ${pct(c.mroas)} |`);
    const mv = out[id] as { move: { trueGainShare: number; medianModelPct: number; medianTruePct: number; medianBestPct: number; capturedShare: number } };
    moveRows.push(
      `| ${id} | ${pct(mv.move.trueGainShare)} | ${pct(mv.move.medianModelPct)} | ${pct(mv.move.medianTruePct)} | ${pct(mv.move.medianBestPct)} | ${pct(mv.move.capturedShare)} |`,
    );
  }
  const mirage = out['demand-mirage'] as { searchUncalibratedExcludes: number };
  md.push(
    '',
    '## Budget move',
    '',
    'Each fit recommends a capped move (every channel within ±30% of current weekly spend, total held). The move is then scored under the simulation’s own curves.',
    '',
    '| Scenario | Seeds where the move raised simulated revenue | Median model projection | Median simulated result | Median best possible | Share of possible gain captured |',
    '|---|---|---|---|---|---|',
    ...moveRows,
    '',
    '## The honest failure',
    '',
    `In Demand Mirage, the uncalibrated Search range excludes the simulated answer in ${Math.round(mirage.searchUncalibratedExcludes * 100)}% of seeds: the model is confidently wrong until a Search lift test is added.`,
    '',
    '## How the story seed is chosen',
    '',
    'Each brand’s story seed is the seed closest to the median of three headline numbers (platform over-claim, projected move, simulated move), chosen among seeds where the model’s digital range and the lift-tested channel’s calibrated ROAS range both contain the answer key. `storyPool` in coverage.json is the share of seeds that qualify. Other seeds behave as the tables above say.',
    '',
    'Raw numbers: `apps/web/public/data/coverage.json`.',
    '',
  );
  const file = { schemaVersion: 1, seeds, draws, scenarios: out };
  const round = (v: unknown): unknown =>
    typeof v === 'number' ? sig(v, 4) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v;
  mkdirSync(join(COVERAGE_PATH, '..'), { recursive: true });
  writeFileSync(COVERAGE_PATH, JSON.stringify(round(file), null, 1) + '\n');
  mkdirSync(join(COVERAGE_DOC, '..'), { recursive: true });
  writeFileSync(COVERAGE_DOC, md.join('\n'));
  console.error(`done in ${((performance.now() - t0) / 1000).toFixed(0)}s`);
}
