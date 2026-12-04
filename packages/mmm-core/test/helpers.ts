import type { AnalysisConfig } from '../src/analyze.ts';

/** Small, quick configuration for tests (coarse grid, few draws). */
export const FAST: AnalysisConfig = {
  point: { grid: 'coarse', cycles: 1, folds: 3 },
  boot: { draws: 24, blockLength: 8, fit: { grid: 'coarse', cycles: 1, folds: 3 } },
  voi: true,
  seed: 1,
};
