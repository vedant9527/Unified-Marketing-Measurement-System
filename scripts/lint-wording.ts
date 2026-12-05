/** Fails if banned wording appears in source, docs or generated narrative data. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { findBannedTerms } from '@overclaim/mmm-core';
import { ROOT } from './paths.ts';

const SCAN = ['api', 'apps', 'packages', 'scripts', 'docs', 'evals', 'README.md'];
const EXT = new Set(['.ts', '.tsx', '.js', '.md', '.json', '.html', '.css']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.vercel', 'fixtures']);
/** Files allowed to contain banned terms: the term list itself and the Limitations page. */
const EXEMPT = new Set([
  'packages/mmm-core/src/wording.ts',
  'api/analyst.js', // generated bundle; includes wording.ts's banned-term list
  'scripts/lint-wording.ts',
  // feeds banned words to the memo validator on purpose
  'packages/mmm-core/test/payload.test.ts',
  // adversarial and honesty-bait questions for the analyst eval, banned words on purpose
  'evals/analyst-cases.json',
  'packages/mmm-core/test/analyst.test.ts',
]);
const LIMITATIONS = ['docs/limitations.md', 'apps/web/src/views/Limitations.tsx'];

function walk(p: string, out: string[]): void {
  const st = statSync(p, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isDirectory()) {
    for (const e of readdirSync(p)) if (!SKIP_DIRS.has(e)) walk(join(p, e), out);
  } else if (EXT.has(extname(p)) && !p.endsWith('package.json') && !p.endsWith('tsconfig.json')) out.push(p);
}

const files: string[] = [];
for (const s of SCAN) walk(join(ROOT, s), files);
let bad = 0;
for (const f of files) {
  const rel = relative(ROOT, f);
  if (EXEMPT.has(rel)) continue;
  const text = readFileSync(f, 'utf8');
  const skip = LIMITATIONS.includes(rel) ? ['caused / causal'] : [];
  for (const h of findBannedTerms(text, skip)) {
    const line = text.slice(0, h.index).split('\n').length;
    console.error(`${rel}:${line}  "${h.match}"  ${h.why}`);
    bad++;
  }
}
if (bad) {
  console.error(`\n${bad} wording issue(s).`);
  process.exit(1);
}
console.error(`wording ok (${files.length} files)`);
