import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { UpstreamError, type Complete } from '../src/analyst.ts';
import { createAnalystHandler } from '../src/analyst-http.ts';
import { askCopilot, checkReallocation, parseCopilotReply, parsePhrase, resolveReallocation, type Reallocation } from '../src/copilot.ts';
import { resultsSchema } from '../src/schema.ts';

const results = resultsSchema.parse(JSON.parse(readFileSync(fileURLToPath(new URL('../../../apps/web/public/data/results.json', import.meta.url)), 'utf8')));
const sc = results.scenarios.find((s) => s.id === 'brand-harvest')!;
const ch = sc.channels;
const x0 = sc.spend.weekly;
const W0 = x0.reduce((a, b) => a + b, 0);
const at = (id: string) => ch.findIndex((c) => c.id === id);
const spend = (shifts: number[]) => shifts.reduce((a, s, i) => a + x0[i] * (1 + s / 100), 0);

describe('parsePhrase', () => {
  const cases: [string, Reallocation][] = [
    ['Move 10% from TV to Search', { changes: [{ channel: 'tv', change: -10, unit: 'pct' }], rebalance_to: 'search', total_pct: null }],
    ['shift $5k from radio spend into social', { changes: [{ channel: 'radio', change: -5000, unit: 'usd' }], rebalance_to: 'social', total_pct: null }],
    ['cut print by 20%', { changes: [{ channel: 'print', change: -20, unit: 'pct' }], rebalance_to: null, total_pct: null }],
    ['Raise display by 15 percent', { changes: [{ channel: 'display', change: 15, unit: 'pct' }], rebalance_to: null, total_pct: null }],
    [
      'cut TV by 20% and put it into search',
      { changes: [{ channel: 'tv', change: -20, unit: 'pct' }], rebalance_to: 'search', total_pct: null },
    ],
    [
      'reduce radio by 10%, raise social by 10%, keep the total the same',
      {
        changes: [
          { channel: 'radio', change: -10, unit: 'pct' },
          { channel: 'social', change: 10, unit: 'pct' },
        ],
        rebalance_to: null,
        total_pct: 100,
      },
    ],
    ['set the total budget to 110%', { changes: [], rebalance_to: null, total_pct: 110 }],
    ['please take 10% from paid search', { changes: [{ channel: 'search', change: -10, unit: 'pct' }], rebalance_to: null, total_pct: null }],
  ];
  for (const [text, want] of cases) it(text, () => expect(parsePhrase(text, ch)).toEqual(want));

  it('returns null for anything it does not fully understand', () => {
    for (const t of ['why is search over-credited?', 'move 10% from TikTok to search', 'move some money around', 'cut tv by a lot', 'move 10% from tv to tv', 'cut tv by 20% and explain why'])
      expect(parsePhrase(t, ch)).toBeNull();
  });
});

describe('resolveReallocation', () => {
  it('moves money between two channels and holds the total', () => {
    const r = resolveReallocation({ changes: [{ channel: 'tv', change: -10, unit: 'pct' }], rebalance_to: 'search', total_pct: null }, x0, ch);
    expect(r.shifts[at('tv')]).toBe(-10);
    expect(r.budgetPct).toBe(100);
    const exact = (x0[at('tv')] * 0.1) / x0[at('search')];
    expect(r.shifts[at('search')]).toBe(Math.round(exact * 100));
    expect(r.shifts.filter((_, i) => i !== at('tv') && i !== at('search')).every((s) => s === 0)).toBe(true);
  });

  it('lets the total follow a cut when nothing absorbs it', () => {
    const r = resolveReallocation({ changes: [{ channel: 'tv', change: -20, unit: 'pct' }], rebalance_to: null, total_pct: null }, x0, ch);
    expect(r.budgetPct).toBe(Math.round((spend(r.shifts) / W0) * 100));
    expect(r.budgetPct).toBeLessThan(100);
    expect(r.notes.join(' ')).toMatch(/total budget moves/);
  });

  it('caps shifts at ±30% and says so', () => {
    const r = resolveReallocation({ changes: [{ channel: 'print', change: -50, unit: 'pct' }], rebalance_to: null, total_pct: null }, x0, ch);
    expect(r.shifts[at('print')]).toBe(-30);
    expect(r.notes.join(' ')).toMatch(/capped/);
  });

  it('converts dollars to percent of the channel', () => {
    const r = resolveReallocation({ changes: [{ channel: 'radio', change: -200, unit: 'usd' }], rebalance_to: null, total_pct: null }, x0, ch);
    expect(r.shifts[at('radio')]).toBe(Math.round((-200 / x0[at('radio')]) * 100));
  });

  it('spreads a target total over the channels the request did not mention', () => {
    const r = resolveReallocation({ changes: [{ channel: 'tv', change: -10, unit: 'pct' }], rebalance_to: null, total_pct: 100 }, x0, ch);
    expect(r.shifts[at('tv')]).toBe(-10);
    expect(Math.abs(spend(r.shifts) / W0 - 1)).toBeLessThan(0.01);
  });

  it('starts from the plan on screen and changes only what the request mentions', () => {
    const base = { shifts: [30, -29, -30, -12, -17, -18], budgetPct: 100 };
    const r = resolveReallocation({ changes: [{ channel: 'tv', change: -10, unit: 'pct' }], rebalance_to: 'search', total_pct: null }, x0, ch, base);
    expect(r.shifts[at('tv')]).toBe(20);
    for (const id of ['radio', 'print', 'social', 'display']) expect(r.shifts[at(id)]).toBe(base.shifts[at(id)]);
    expect(r.shifts[at('search')]).toBeGreaterThan(-12);
    expect(Math.abs(spend(r.shifts) / spend(base.shifts) - 1)).toBeLessThan(0.01);
  });

  it('rejects unknown channels in model arguments', () => {
    expect(checkReallocation({ changes: [{ channel: 'tiktok', change: 5, unit: 'pct' }], rebalance_to: null, total_pct: null }, ch)).toBeNull();
    expect(checkReallocation({ changes: [], rebalance_to: null, total_pct: null }, ch)).toBeNull();
  });
});

describe('model replies', () => {
  it('parses a proposal through fences and reasoning', () => {
    const raw = '<think>hmm</think>```json\n{"tool":"simulate_reallocation","arguments":{"changes":[{"channel":"tv","change":-10,"unit":"pct"}],"rebalance_to":"search","total_pct":null}}\n```';
    expect(parseCopilotReply(raw, ch)).toEqual({
      kind: 'proposal',
      args: { changes: [{ channel: 'tv', change: -10, unit: 'pct' }], rebalance_to: 'search', total_pct: null },
    });
  });
  it('reads none and rejects junk', () => {
    expect(parseCopilotReply('{"tool":"none","reason":"a question"}', ch)).toEqual({ kind: 'none', reason: 'a question' });
    expect(parseCopilotReply('sure! moving money now', ch).kind).toBe('invalid');
    expect(parseCopilotReply('{"tool":"simulate_reallocation","arguments":{"changes":[{"channel":"facebook","change":1,"unit":"pct"}],"rebalance_to":null,"total_pct":null}}', ch).kind).toBe('invalid');
  });

  it('falls back to the second model after an invalid reply or an upstream error', async () => {
    const good = '{"tool":"none","reason":"question"}';
    const replies: (string | Error)[] = ['nope', good];
    const complete: Complete = async () => {
      const r = replies.shift()!;
      if (r instanceof Error) throw r;
      return r;
    };
    const out = await askCopilot({ text: 'why?', channels: ch, complete, models: ['a', 'b'] });
    expect(out.model).toBe('b');
    expect(out.attempts[0].invalid).toBe(true);
    replies.push(new UpstreamError(429, 'a'), good);
    expect((await askCopilot({ text: 'why?', channels: ch, complete, models: ['a', 'b'] })).attempts[0].status).toBe(429);
  });

  it('serves copilot mode over HTTP as JSON', async () => {
    const reply = '{"tool":"simulate_reallocation","arguments":{"changes":[{"channel":"print","change":-25,"unit":"pct"}],"rebalance_to":"display","total_pct":null}}';
    const h = createAnalystHandler({ results, env: {}, complete: async () => reply });
    const res = await h(
      new Request('https://o.example/api/analyst', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://o.example' },
        body: JSON.stringify({ mode: 'copilot', question: 'a quarter of print into display', scenario: 'brand-harvest', calibrated: true }),
      }),
    );
    expect(await res.json()).toMatchObject({ source: 'live', kind: 'proposal', args: { rebalance_to: 'display' } });
  });
});

describe('channel guards from the first live eval', () => {
  const sc = results.scenarios.find((s) => s.id === 'brand-harvest')!;
  it('answers "none" for a platform the brand does not have, without a model call', async () => {
    let calls = 0;
    const out = await askCopilot({ text: 'Move 10% from TikTok to Search', channels: sc.channels, models: ['m'], complete: async () => (calls++, '') });
    expect(out.parse).toEqual({ kind: 'none', reason: 'this brand has no TikTok channel' });
    expect(calls).toBe(0);
  });
  it('rejects a proposal whose rebalance channel is also changed', () => {
    expect(checkReallocation({ changes: [{ channel: 'search', change: 10, unit: 'pct' }], rebalance_to: 'search', total_pct: null }, sc.channels)).toBeNull();
  });
});
