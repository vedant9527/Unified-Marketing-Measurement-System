import { describe, expect, it } from 'vitest';
import { generateScenario, SCENARIO_IDS } from '../src/generate.ts';
import { corr } from '../src/stats.ts';

describe('scenario generator', () => {
  it('is deterministic for a seed', () => {
    const a = generateScenario('twins', 11);
    const b = generateScenario('twins', 11);
    expect(Array.from(a.data.revenue)).toEqual(Array.from(b.data.revenue));
    expect(a.liftTests).toEqual(b.liftTests);
  });

  it.each(SCENARIO_IDS)('%s emits 6 channels x 104 weeks, an answer key and lift tests', (id) => {
    const s = generateScenario(id, 2);
    expect(s.data.weeks).toBe(104);
    expect(s.data.spend).toHaveLength(6);
    for (const x of s.data.spend) for (const v of x) expect(v).toBeGreaterThanOrEqual(0);
    for (const v of s.truth.contribution) expect(v).toBeGreaterThan(0);
    for (const v of s.truth.mroas) expect(v).toBeGreaterThan(0);
    expect(s.liftTests.length).toBeGreaterThan(0);
    expect(s.flaws.length).toBeGreaterThan(0);
    // last-click never credits offline channels
    s.data.channels.forEach((c, i) => c.kind === 'offline' && expect(s.lastClick[i]).toBe(0));
  });

  it('only Clean Room matches the model; the others carry six or more flaws', () => {
    expect(generateScenario('clean-room', 1).flaws).toHaveLength(1);
    for (const id of SCENARIO_IDS.filter((x) => x !== 'clean-room')) expect(generateScenario(id, 1).flaws.length).toBeGreaterThanOrEqual(6);
  });

  it('Twins moves TV and Radio together; other scenarios do not', () => {
    for (let seed = 1; seed <= 5; seed++) {
      expect(corr(generateScenario('twins', seed).data.spend[0], generateScenario('twins', seed).data.spend[1])).toBeGreaterThan(0.85);
      const b = generateScenario('brand-harvest', seed);
      expect(Math.abs(corr(b.data.spend[0], b.data.spend[1]))).toBeLessThan(0.5);
    }
  });

  it('Brand Harvest platforms over-claim digital revenue', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const s = generateScenario('brand-harvest', seed);
      const dig = [3, 4, 5];
      const claimed = dig.reduce((p, c) => p + s.platformReported[c], 0);
      const truth = dig.reduce((p, c) => p + s.truth.contribution[c], 0);
      expect(claimed / truth).toBeGreaterThan(1.4);
    }
  });

  it('lift readouts scatter around their noise-free value', () => {
    const ratios: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const s = generateScenario('slow-burn', seed);
      ratios.push(s.liftTests[0].incremental / s.liftTruth[0]);
    }
    const m = ratios.reduce((p, v) => p + v, 0) / ratios.length;
    expect(Math.abs(m - 1)).toBeLessThan(0.12);
  });
});
