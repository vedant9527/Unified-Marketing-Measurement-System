/**
 * Terms the product never uses about its own estimates. Shared by the memo
 * validator and the repo-wide wording lint. This file is exempt from the lint.
 */
export interface BannedTerm {
  label: string;
  pattern: RegExp;
  why: string;
}

export const BANNED_TERMS: BannedTerm[] = [
  { label: 'Bayesian', pattern: /\bbayesian\b/i, why: 'the estimator is regularized regression with lift-test priors, not a full Bayesian model' },
  { label: 'posterior', pattern: /\bposteriors?\b/i, why: 'no posterior is computed' },
  { label: 'credible interval', pattern: /\bcredible intervals?\b/i, why: 'ranges are bootstrap percentiles; call them "90% range"' },
  { label: 'caused / causal', pattern: /\bcaus(?:ed|al|ally|ality|ation)\b/i, why: 'MMM output is correlational; allowed only on the Limitations page' },
  { label: 'proven', pattern: /\bproven\b/i, why: 'nothing here proves an effect' },
  { label: 'guarantee', pattern: /\bguarantee(?:s|d)?\b/i, why: 'no outcome is guaranteed' },
  { label: 'accuracy', pattern: /\baccuracy\b/i, why: 'report coverage and error, not "accuracy"' },
  { label: 'confidence score', pattern: /\bconfidence scores?\b/i, why: 'there is no such score' },
  { label: 'true ROAS', pattern: /\btrue roas\b/i, why: 'only the simulated answer key has a known ROAS; say "simulated ROAS"' },
  { label: 'actually drove', pattern: /\bactually drove\b/i, why: 'only acceptable next to "simulated"' },
  { label: 'incrementality', pattern: /\bincrementality\b/i, why: 'MMM estimates are not incrementality measurements' },
  { label: 'MTA', pattern: /\bMTA\b/, why: 'last-click is not multi-touch attribution' },
];

/** Exact phrases that are allowed even though they contain a banned term. */
export const ALLOWED_PHRASES: RegExp[] = [/claimed vs\.? caused/gi];

export interface WordingHit {
  label: string;
  match: string;
  index: number;
  why: string;
}

export function findBannedTerms(text: string, skip: string[] = []): WordingHit[] {
  let cleaned = text;
  for (const p of ALLOWED_PHRASES) cleaned = cleaned.replace(p, (m) => ' '.repeat(m.length));
  const hits: WordingHit[] = [];
  for (const t of BANNED_TERMS) {
    if (skip.includes(t.label)) continue;
    const re = new RegExp(t.pattern.source, t.pattern.flags.includes('g') ? t.pattern.flags : t.pattern.flags + 'g');
    for (const m of cleaned.matchAll(re)) {
      if (t.label === 'actually drove' && /simulated/i.test(cleaned.slice(Math.max(0, m.index! - 40), m.index! + 60))) continue;
      hits.push({ label: t.label, match: m[0], index: m.index!, why: t.why });
    }
  }
  return hits;
}
