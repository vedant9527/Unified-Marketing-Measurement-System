import { describe, expect, it } from 'vitest';
import { autoMap, buildDataset, channelLabel, CSV_TEMPLATE, datasetToCsv, parseCsv, type ColumnRole } from '../src/csv.ts';
import { generateScenario } from '../src/generate.ts';
import { analyzeUpload } from '../src/upload.ts';

/** A clean weekly CSV with `n` rows. */
function weekly(n: number, extra: (t: number) => string[] = () => []): string {
  const lines = ['date,revenue,spend_tv,spend_search'];
  for (let t = 0; t < n; t++) {
    const d = new Date(Date.UTC(2024, 0, 1) + t * 7 * 86_400_000).toISOString().slice(0, 10);
    lines.push([d, 100000 + 1000 * Math.sin(t), 5000 + 300 * Math.cos(t / 3), 3000 + 200 * Math.sin(t / 5), ...extra(t)].join(','));
  }
  return lines.join('\n');
}

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, CRLF and a BOM', () => {
    const t = parseCsv('﻿date,"note, with comma",revenue\r\n2024-01-01,"say ""hi""",5\r\n');
    expect(t.headers).toEqual(['date', 'note, with comma', 'revenue']);
    expect(t.rows).toEqual([['2024-01-01', 'say "hi"', '5']]);
  });
});

describe('column mapping (the four mapping cases)', () => {
  const cases: [string, string[], ColumnRole[]][] = [
    ['template headers', ['date', 'revenue', 'spend_tv', 'spend_search', 'ctrl_price'], ['date', 'revenue', 'spend', 'spend', 'control']],
    ['Robyn-style headers', ['DATE', 'revenue', 'tv_S', 'ooh_S', 'print_S', 'facebook_I', 'search_clicks_P', 'search_S', 'competitor_sales_B', 'facebook_S', 'events', 'newsletter'], ['date', 'revenue', 'spend', 'spend', 'spend', 'ignore', 'ignore', 'spend', 'control', 'spend', 'control', 'control']],
    ['conversions and _spend suffixes', ['week_start', 'orders', 'tv_spend', 'paid_social_spend', 'region'], ['date', 'conversions', 'spend', 'spend', 'ignore']],
    ['sales and cost columns', ['Week', 'Net_Sales', 'cost_radio', 'display_cost', 'promo_flag'], ['date', 'revenue', 'spend', 'spend', 'control']],
  ];
  for (const [label, headers, want] of cases) it(label, () => expect(autoMap(headers).roles).toEqual(want));

  it('names channels from their headers', () => {
    expect(channelLabel('spend_paid_search')).toBe('Paid search');
    expect(channelLabel('tv_S')).toBe('TV');
    expect(channelLabel('display_cost')).toBe('Display');
  });
});

describe('buildDataset: five recoverable errors', () => {
  const table = (text: string) => parseCsv(text);
  const build = (text: string, fixes = {}) => {
    const t = table(text);
    return buildDataset(t, autoMap(t.headers), fixes);
  };

  it('builds a clean file with aliased channel ids', () => {
    const r = build(weekly(60));
    expect(r.errors).toEqual([]);
    expect(r.dataset!.channels.map((c) => c.id)).toEqual(['ch_1', 'ch_2']);
    expect(r.channelNames).toEqual(['TV', 'Search']);
    expect(r.dataset!.weeks).toBe(60);
    expect(r.warnings.some((w) => w.code === 'few_rows')).toBe(true);
  });

  it('1. missing_column: no spend column', () => {
    const t = table('date,revenue,notes\n2024-01-01,5,a');
    expect(buildDataset(t, autoMap(t.headers)).errors[0].code).toBe('missing_column');
  });

  it('2. bad_dates: a few unreadable dates can be dropped', () => {
    const text = weekly(60).replace('2024-01-08', 'next week');
    expect(build(text).errors[0]).toMatchObject({ code: 'bad_dates', fix: 'dropBadDates' });
    const fixed = build(text, { dropBadDates: true });
    expect(fixed.errors).toEqual([]);
    expect(fixed.rowsUsed).toBe(59);
  });

  it('3. duplicate_dates: rows sharing a date are added up', () => {
    const lines = weekly(60).split('\n');
    lines.splice(2, 0, lines[1]); // repeat the first data row
    const text = lines.join('\n');
    expect(build(text).errors[0]).toMatchObject({ code: 'duplicate_dates', fix: 'mergeDuplicates' });
    const fixed = build(text, { mergeDuplicates: true });
    expect(fixed.rowsUsed).toBe(60);
    const first = parseCsv(weekly(60)).rows[0];
    expect(fixed.dataset!.spend[0][0]).toBeCloseTo(2 * Number(first[2]));
  });

  it('4. bad_numbers: blanks and negative spend are set to zero on request', () => {
    const lines = weekly(60).split('\n');
    lines[3] = lines[3].replace(/,[^,]+$/, ',-50');
    lines[4] = lines[4].replace(/,[^,]+$/, ',');
    const text = lines.join('\n');
    expect(build(text).errors[0]).toMatchObject({ code: 'bad_numbers', fix: 'zeroBadNumbers' });
    const fixed = build(text, { zeroBadNumbers: true });
    expect(fixed.errors).toEqual([]);
    expect(fixed.dataset!.spend[1][2]).toBe(0);
  });

  it('5. size: too few weeks blocks; too many can be trimmed to the latest', () => {
    expect(build(weekly(30)).errors[0].code).toBe('size');
    expect(build(weekly(30)).errors[0].fix).toBeUndefined();
    const big = weekly(530);
    expect(build(big).errors[0]).toMatchObject({ code: 'size', fix: 'keepLatest' });
    expect(build(big, { keepLatest: true }).rowsUsed).toBe(520);
  });

  it('warns about gaps, mostly-zero channels and channels that move together', () => {
    const lines = weekly(80).split('\n');
    lines.splice(10, 1); // a missing week
    const gap = build(lines.join('\n'));
    expect(gap.warnings.some((w) => w.code === 'gaps')).toBe(true);

    const twins = ['date,revenue,spend_tv,spend_radio,spend_print'];
    for (let t = 0; t < 80; t++) {
      const d = new Date(Date.UTC(2024, 0, 1) + t * 7 * 86_400_000).toISOString().slice(0, 10);
      twins.push([d, 1000 + t, 100 + t, 200 + 2 * t, t % 10 === 0 ? 50 : 0].join(','));
    }
    const w = build(twins.join('\n')).warnings.map((x) => x.code);
    expect(w).toContain('move_together');
    expect(w).toContain('mostly_zero');
  });

  it('sorts rows that are out of order', () => {
    const lines = weekly(60).split('\n');
    const [h, ...rows] = lines;
    const r = build([h, ...rows.reverse()].join('\n'));
    expect(r.errors).toEqual([]);
    expect(r.dataset!.startDate).toBe('2024-01-01');
  });

  it('accepts the downloadable template headers', () => {
    const t = parseCsv(CSV_TEMPLATE);
    expect(autoMap(t.headers).roles).toEqual(['date', 'revenue', 'spend', 'spend', 'spend', 'control']);
  });
});

describe('sample and live fit', () => {
  it('round-trips a simulated brand through CSV and fits it quickly', () => {
    const s = generateScenario('clean-room', 3);
    const csv = datasetToCsv(s.data, s.data.channels.map((c) => c.name));
    const t = parseCsv(csv);
    const r = buildDataset(t, autoMap(t.headers));
    expect(r.errors).toEqual([]);
    expect(r.dataset!.weeks).toBe(s.data.weeks);
    expect(t.headers.at(-1)).toBe('ctrl_price');
    expect(r.channelNames).toEqual(s.data.channels.map((c) => (c.name.length <= 3 ? c.name.toUpperCase() : c.name)));
    const t0 = performance.now();
    const fit = analyzeUpload(r.dataset!);
    expect(performance.now() - t0).toBeLessThan(10_000);
    expect(fit.draws).toBe(100);
    expect(fit.roas).toHaveLength(6);
    expect(fit.recommended.reduce((a, b) => a + b, 0)).toBeCloseTo(fit.x0.reduce((a, b) => a + b, 0), 0);
  });
});
