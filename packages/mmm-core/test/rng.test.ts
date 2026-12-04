import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng.ts';

describe('Rng (xoshiro128**)', () => {
  it('gives the same stream for the same seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 1000; i++) expect(a.nextU32()).toBe(b.nextU32());
  });

  it('gives different streams for different seeds', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    const same = Array.from({ length: 50 }, () => a.nextU32() === b.nextU32()).filter(Boolean).length;
    expect(same).toBeLessThan(2);
  });

  it('pins the first outputs so platform drift is caught', () => {
    const r = new Rng(20261203);
    expect([r.nextU32(), r.nextU32(), r.nextU32()]).toMatchInlineSnapshot(`
      [
        1660036817,
        1479610047,
        1869540006,
      ]
    `);
  });

  it('draws uniforms in [0,1) and roughly standard normals', () => {
    const r = new Rng(7);
    let s = 0;
    let s2 = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const u = r.uniform();
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      const z = r.normal();
      s += z;
      s2 += z * z;
    }
    expect(Math.abs(s / n)).toBeLessThan(0.03);
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.05);
  });

  it('scales Student-t to unit variance', () => {
    const r = new Rng(9);
    let s2 = 0;
    const n = 40000;
    for (let i = 0; i < n; i++) s2 += r.studentT(5) ** 2;
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.1);
  });
});
