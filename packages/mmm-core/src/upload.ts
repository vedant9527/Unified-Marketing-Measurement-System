/**
 * Fits a visitor's own data in the browser (worker). No answer key exists
 * for real data, so the result has ranges, a capped plan and a test ranking,
 * never a grade. Live settings: 100 bootstrap draws on a local grid around
 * the point fit, labeled "indicative".
 */
import { analyzeDataset, type AnalysisConfig, type CurveBand } from './analyze.ts';
import { LIVE_BOOTSTRAP } from './bootstrap.ts';
import type { SimulateResult } from './optimize.ts';
import type { Interval } from './stats.ts';
import type { Dataset } from './types.ts';

export const UPLOAD_ANALYSIS: AnalysisConfig = {
  point: { grid: 'full', cycles: 1, folds: 3 },
  boot: { ...LIVE_BOOTSTRAP, draws: 100 },
  voi: true,
  seed: 20261204,
};

export interface UploadResult {
  channels: { id: string; name: string }[];
  weeks: number;
  draws: number;
  holdoutMape: number;
  roas: Interval[];
  contribution: Interval[];
  mroasMid: number[];
  x0: number[];
  recommended: number[];
  lo: number[];
  hi: number[];
  move: SimulateResult;
  tests: { channel: number; evsi: number; cost: number }[];
  curves: CurveBand[];
  cannotSeparate: [number, number][];
}

export function analyzeUpload(ds: Dataset, onProgress?: (done: number, total: number) => void): UploadResult {
  const f = analyzeDataset(ds, [], UPLOAD_ANALYSIS, onProgress);
  return {
    channels: ds.channels.map((c) => ({ id: c.id, name: c.name })),
    weeks: ds.weeks,
    draws: f.draws.length,
    holdoutMape: f.point.mape,
    roas: f.intervals.map((i) => i.roas),
    contribution: f.intervals.map((i) => i.contribution),
    mroasMid: f.intervals.map((i) => i.mroas.p50),
    x0: f.x0,
    recommended: f.recommended,
    lo: f.bounds.lo,
    hi: f.bounds.hi,
    move: f.move,
    tests: f.tests.map((t) => ({ channel: t.channel, evsi: t.evsi, cost: t.cost })),
    curves: f.curves,
    cannotSeparate: f.cannotSeparate,
  };
}
