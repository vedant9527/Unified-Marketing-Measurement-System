import { describe, expect, it } from 'vitest';
import { analyzeScenario } from '../src/analyze.ts';
import { generateScenario } from '../src/generate.ts';
import { buildResults, formatFact, toPacket } from '../src/payload.ts';
import { resultsSchema } from '../src/schema.ts';
import { validateMemo } from '../src/validator.ts';
import { FAST } from './helpers.ts';

const results = buildResults([analyzeScenario(generateScenario('brand-harvest', 1), FAST)]);
const packet = toPacket(results.scenarios[0], true, results.story);

describe('results payload', () => {
  it('matches the versioned schema', () => {
    expect(() => resultsSchema.parse(JSON.parse(JSON.stringify(results)))).not.toThrow();
  });

  it('emits analyst fact keys for every channel', () => {
    for (const ch of ['tv', 'radio', 'print', 'search', 'social', 'display'])
      for (const k of ['roas_low', 'roas_mid', 'roas_high', 'roas_answer_key', 'spend_now', 'spend_plan', 'shift'])
        expect(packet.facts[`${ch}_${k}`]).toBeDefined();
    expect(packet.facts.claimed_digital.unit).toBe('usd');
    for (const k of Object.keys(packet.facts)) expect(k).toMatch(/^[a-z_]+$/);
  });

  it('formats facts for display', () => {
    expect(formatFact({ value: 1_900_000, unit: 'usd' })).toBe('$1.9M');
    expect(formatFact({ value: 25_300, unit: 'usd' })).toBe('$25K');
    expect(formatFact({ value: 0.113, unit: 'pct' })).toBe('+11%');
    expect(formatFact({ value: -0.052, unit: 'pct' })).toBe('−5.2%');
    expect(formatFact({ value: 1.234, unit: 'ratio' })).toBe('1.23');
  });
});

describe('memo validator', () => {
  const ok = (t: string) => validateMemo(t, packet);

  it('accepts a grounded memo and fills its placeholders', () => {
    const r = ok('Platforms reported {{claimed_digital}}; the answer key says {{answer_key_digital}}. Search returns {{search_roas_mid}} per dollar.');
    expect(r.errors).toEqual([]);
    expect(r.rendered).toContain('$');
    expect(r.rendered).not.toContain('{{');
  });

  it('rejects bare digits', () => {
    expect(ok('Search returns 2.3 per dollar.').ok).toBe(false);
    expect(ok('Over {{weeks}} weeks, about 40% came from TV.').ok).toBe(false);
  });

  it('rejects number words', () => {
    expect(ok('TV is roughly twice as efficient as Radio.').errors.join()).toMatch(/number word/);
    expect(ok('Search earns three times its cost.').ok).toBe(false);
  });

  it('rejects banned terms', () => {
    expect(ok('The Bayesian posterior shows TV works.').errors.join()).toMatch(/banned/);
    expect(ok('Search ads caused the lift.').ok).toBe(false);
    expect(ok('Our accuracy is high.').ok).toBe(false);
  });

  it('rejects unknown keys and malformed placeholders', () => {
    expect(ok('TV returns {{tv_roas_best}}.').errors.join()).toMatch(/unknown key/);
    expect(ok('TV returns {{tv_roas_mid}.').ok).toBe(false);
  });

  it('rejects channels the scenario does not have', () => {
    expect(ok('Move budget from TV to TikTok.').errors.join()).toMatch(/unknown channel/);
    expect(ok('Email and podcasts look strong.').ok).toBe(false);
    expect(ok('Move budget from TV to Social.').ok).toBe(true);
  });

  it('rejects an empty memo', () => {
    expect(ok('   ').ok).toBe(false);
  });
});
