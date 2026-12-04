import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RESULTS_PATH = join(ROOT, 'apps/web/public/data/results.json');
export const COVERAGE_PATH = join(ROOT, 'apps/web/public/data/coverage.json');
export const COVERAGE_DOC = join(ROOT, 'docs/coverage.md');
export const FIXTURE_DIR = join(ROOT, 'validation/fixtures');
export const STORY_PATH = join(ROOT, 'apps/web/src/data/story.json');
export const DRAWS_DIR = join(ROOT, 'apps/web/public/data/draws');
