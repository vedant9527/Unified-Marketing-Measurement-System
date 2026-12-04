/**
 * "Your data" (beta): turns a weekly CSV into a Dataset in the browser.
 * Nothing here sends data anywhere. Channel names stay in the tab; the
 * engine sees aliased ids (ch_1..n).
 *
 * Schema: a date column, revenue or conversions, 1-8 spend columns, optional
 * controls. Five recoverable errors, each with a fix: missing_column,
 * bad_dates, duplicate_dates, bad_numbers, size. Warnings do not block.
 */
import { corr } from './stats.ts';
import type { Dataset } from './types.ts';

export const CSV_LIMITS = { bytes: 5 * 1024 * 1024, maxRows: 520, minRows: 40, warnRows: 78, maxSpend: 8, maxControls: 4 };

export type ColumnRole = 'date' | 'revenue' | 'conversions' | 'spend' | 'control' | 'ignore';

export interface Mapping {
  roles: ColumnRole[];
}

/** Fixes the visitor has switched on. Each one answers one error. */
export interface CsvFixes {
  dropBadDates?: boolean;
  mergeDuplicates?: boolean;
  zeroBadNumbers?: boolean;
  keepLatest?: boolean;
}

export type ErrorCode = 'missing_column' | 'bad_dates' | 'duplicate_dates' | 'bad_numbers' | 'size';

export interface CsvIssue {
  code: ErrorCode | 'few_rows' | 'gaps' | 'mostly_zero' | 'move_together' | 'sorted';
  message: string;
  /** The fix, in words; `fix` names the CsvFixes switch when one button repairs it. */
  help: string;
  fix?: keyof CsvFixes;
}

export interface CsvTable {
  headers: string[];
  rows: string[][];
}

// ---------------------------------------------------------------------------
// Parsing

/** RFC 4180-style CSV: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv(text: string): CsvTable {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  const headers = (rows.shift() ?? []).map((h) => h.trim());
  return { headers, rows: rows.map((r) => headers.map((_, i) => (r[i] ?? '').trim())) };
}

/** Guesses each column's role from its header. */
export function autoMap(headers: string[]): Mapping {
  const roles: ColumnRole[] = headers.map(() => 'ignore');
  const norm = headers.map((h) => h.toLowerCase().trim());
  const pick = (re: RegExp, role: ColumnRole) => {
    const i = norm.findIndex((h, k) => roles[k] === 'ignore' && re.test(h));
    if (i >= 0) roles[i] = role;
    return i >= 0;
  };
  if (!pick(/^(date|week|week_start|week_starting|week_of|ds|period|dt)$/, 'date')) pick(/date|week/, 'date');
  const outcomeRules: [RegExp, ColumnRole][] = [
    [/^(revenue|sales|net_sales|gross_sales|revenue_usd|kpi_revenue)$/, 'revenue'],
    [/^(conversions|orders|purchases|signups|leads)$/, 'conversions'],
    [/revenue|sales/, 'revenue'],
    [/conversion|order/, 'conversions'],
  ];
  for (const [re, role] of outcomeRules) if (pick(re, role)) break;
  norm.forEach((h, k) => {
    if (roles[k] !== 'ignore') return;
    if (/^spend_|_spend$|_cost$|^cost_|_s$/.test(h) && !/impression|click|_i$/.test(h)) roles[k] = 'spend';
    else if (/^ctrl_|^control_|^(price|promo|promotion|competitor_sales|events|newsletter)/.test(h)) roles[k] = 'control';
  });
  return { roles };
}

/** Readable channel name from a spend header: spend_paid_search -> Paid search. */
export function channelLabel(header: string): string {
  const core = header
    .replace(/^spend_|^cost_/i, '')
    .replace(/_spend$|_cost$|_s$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  const s = core || header;
  return (s.length <= 3 ? s.toUpperCase() : s[0].toUpperCase() + s.slice(1)).slice(0, 24);
}

function parseDate(s: string): number | null {
  const t = s.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) return Date.UTC(+m[3], +m[1] - 1, +m[2]); // US month/day/year
  return null;
}

function parseNumber(s: string): number | null {
  const t = s.replace(/[$,\s]/g, '');
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function thanksgiving(year: number): number {
  const nov1 = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  return Date.UTC(year, 10, 1 + ((4 - nov1 + 7) % 7) + 21);
}

/** Weeks containing US Thanksgiving, the week after it, or Christmas. */
function holidayWeek(start: number): boolean {
  const y = new Date(start).getUTCFullYear();
  const marks = [thanksgiving(y), thanksgiving(y) + 7 * DAY, Date.UTC(y, 11, 25), thanksgiving(y - 1) + 7 * DAY, Date.UTC(y - 1, 11, 25)];
  return marks.some((d) => d >= start && d < start + 7 * DAY);
}

export interface BuildResult {
  dataset: Dataset | null;
  /** Spend column headers, in channel order (ch_1..n). Stays in the browser. */
  channelNames: string[];
  outcome: 'revenue' | 'conversions';
  errors: CsvIssue[];
  warnings: CsvIssue[];
  rowsUsed: number;
}

/** Validates the table under a mapping and fixes, and builds the Dataset when nothing blocks. */
export function buildDataset(table: CsvTable, mapping: Mapping, fixes: CsvFixes = {}): BuildResult {
  const errors: CsvIssue[] = [];
  const warnings: CsvIssue[] = [];
  const roles = mapping.roles;
  const dateCol = roles.indexOf('date');
  const revCol = roles.indexOf('revenue');
  const convCol = roles.indexOf('conversions');
  const outCol = revCol >= 0 ? revCol : convCol;
  const outcome: 'revenue' | 'conversions' = revCol >= 0 || convCol < 0 ? 'revenue' : 'conversions';
  const spendCols = roles.map((r, i) => (r === 'spend' ? i : -1)).filter((i) => i >= 0);
  const ctrlCols = roles.map((r, i) => (r === 'control' ? i : -1)).filter((i) => i >= 0);
  const channelNames = spendCols.map((i) => channelLabel(table.headers[i]));
  const empty = (): BuildResult => ({ dataset: null, channelNames, outcome, errors, warnings, rowsUsed: 0 });

  const missing = [dateCol < 0 && 'a date column', outCol < 0 && 'a revenue or conversions column', !spendCols.length && 'at least one spend column'].filter(Boolean);
  if (missing.length) {
    errors.push({ code: 'missing_column', message: `The mapping has no ${missing.join(', no ')}.`, help: 'Pick the right role for each column in the mapping above. Spend columns usually start with spend_.' });
  }
  if (roles.filter((r) => r === 'revenue' || r === 'conversions').length > 1) {
    errors.push({ code: 'missing_column', message: 'More than one column is marked as the outcome.', help: 'Keep one revenue or conversions column and set the others to Ignore.' });
  }
  if (spendCols.length > CSV_LIMITS.maxSpend || ctrlCols.length > CSV_LIMITS.maxControls) {
    errors.push({
      code: 'size',
      message: `Up to ${CSV_LIMITS.maxSpend} spend and ${CSV_LIMITS.maxControls} control columns are supported; this mapping has ${spendCols.length} and ${ctrlCols.length}.`,
      help: 'Set the smallest channels to Ignore, or combine them into one column before uploading.',
    });
  }
  if (errors.length) return empty();

  // dates
  let rows = table.rows.map((r) => ({ r, t: parseDate(r[dateCol]) }));
  const badDates = rows.filter((x) => x.t === null);
  if (badDates.length) {
    if (fixes.dropBadDates && badDates.length <= Math.max(3, rows.length * 0.05)) {
      rows = rows.filter((x) => x.t !== null);
      warnings.push({ code: 'sorted', message: `Dropped ${badDates.length} row(s) with unreadable dates.`, help: '' });
    } else {
      const few = badDates.length <= Math.max(3, rows.length * 0.05);
      errors.push({
        code: 'bad_dates',
        message: `${badDates.length} date(s) could not be read, for example "${badDates[0].r[dateCol]}".`,
        help: few ? 'Drop those rows, or write dates as YYYY-MM-DD.' : 'Write dates as YYYY-MM-DD (or MM/DD/YYYY), one row per week.',
        fix: few ? 'dropBadDates' : undefined,
      });
      return empty();
    }
  }
  const sorted = rows.every((x, i) => i === 0 || x.t! >= rows[i - 1].t!);
  rows = [...rows].sort((a, b) => a.t! - b.t!);
  if (!sorted) warnings.push({ code: 'sorted', message: 'Rows were not in date order, so they were sorted.', help: '' });

  // numbers
  const numCols = [outCol, ...spendCols, ...ctrlCols];
  let bad = 0;
  let firstBad = '';
  const values = rows.map((x) =>
    numCols.map((c, k) => {
      const v = parseNumber(x.r[c]);
      const isSpendOrOutcome = k <= spendCols.length;
      if (v === null || (isSpendOrOutcome && v < 0)) {
        bad++;
        if (!firstBad) firstBad = `${table.headers[c]} on ${iso(x.t!)} is "${x.r[c]}"`;
        return fixes.zeroBadNumbers ? 0 : NaN;
      }
      return v;
    }),
  );
  if (bad && !fixes.zeroBadNumbers) {
    errors.push({
      code: 'bad_numbers',
      message: `${bad} cell(s) are blank, not numbers, or negative spend; for example ${firstBad}.`,
      help: 'Treat them as zero, or correct them in the file.',
      fix: 'zeroBadNumbers',
    });
    return empty();
  }
  if (bad) warnings.push({ code: 'sorted', message: `${bad} blank, non-numeric or negative cell(s) were set to zero.`, help: '' });

  // duplicates
  type Row = { t: number; v: number[] };
  let merged: Row[] = rows.map((x, i) => ({ t: x.t!, v: values[i] }));
  const dupCount = merged.filter((x, i) => i > 0 && x.t === merged[i - 1].t).length;
  if (dupCount) {
    if (!fixes.mergeDuplicates) {
      const d = merged.find((x, i) => i > 0 && x.t === merged[i - 1].t)!;
      errors.push({ code: 'duplicate_dates', message: `${dupCount} date(s) appear more than once, for example ${iso(d.t)}.`, help: 'Add up the rows that share a date (for example one row per region).', fix: 'mergeDuplicates' });
      return empty();
    }
    const out: Row[] = [];
    for (const x of merged) {
      const last = out[out.length - 1];
      if (last && last.t === x.t) last.v = last.v.map((v, k) => (k > spendCols.length ? (v + x.v[k]) / 2 : v + x.v[k]));
      else out.push({ t: x.t, v: x.v.slice() });
    }
    merged = out;
    warnings.push({ code: 'sorted', message: `Added up ${dupCount} duplicate date row(s). Controls were averaged.`, help: '' });
  }

  // size
  if (merged.length > CSV_LIMITS.maxRows) {
    if (!fixes.keepLatest) {
      errors.push({ code: 'size', message: `${merged.length} weeks is more than the ${CSV_LIMITS.maxRows}-week limit.`, help: `Keep the latest ${CSV_LIMITS.maxRows} weeks.`, fix: 'keepLatest' });
      return empty();
    }
    merged = merged.slice(-CSV_LIMITS.maxRows);
  }
  if (merged.length < CSV_LIMITS.minRows) {
    errors.push({
      code: 'size',
      message: `${merged.length} weeks is too few; the model needs at least ${CSV_LIMITS.minRows}.`,
      help: 'Add more weeks of history, or use the sample to see how the tab works.',
    });
    return empty();
  }

  // warnings
  if (merged.length < CSV_LIMITS.warnRows) warnings.push({ code: 'few_rows', message: `${merged.length} weeks is short; ranges will be wide. A year and a half or more is better.`, help: '' });
  const gaps = merged.filter((x, i) => i > 0 && Math.abs(x.t - merged[i - 1].t - 7 * DAY) > DAY).length;
  if (gaps) warnings.push({ code: 'gaps', message: `${gaps} step(s) between rows are not one week, so some weeks are missing or the data is not weekly.`, help: '' });

  const T = merged.length;
  const spend = spendCols.map((_, c) => Float64Array.from(merged, (x) => x.v[1 + c]));
  const revenue = Float64Array.from(merged, (x) => x.v[0]);
  spend.forEach((s, c) => {
    const zeros = s.filter((v) => v === 0).length;
    if (zeros > 0.8 * T) warnings.push({ code: 'mostly_zero', message: `${channelNames[c]} is zero in most weeks, so its range will be wide.`, help: '' });
  });
  for (let a = 0; a < spend.length; a++)
    for (let b = a + 1; b < spend.length; b++)
      if (Math.abs(corr(spend[a], spend[b])) > 0.85)
        warnings.push({ code: 'move_together', message: `${channelNames[a]} and ${channelNames[b]} spend move together, so the model cannot split their credit without a test.`, help: '' });

  const controls = ctrlCols.map((_, k) => {
    const raw = merged.map((x) => x.v[1 + spendCols.length + k]);
    const mean = raw.reduce((p, v) => p + v, 0) / T;
    const sd = Math.sqrt(raw.reduce((p, v) => p + (v - mean) ** 2, 0) / T) || 1;
    return Float64Array.from(raw, (v) => (v - mean) / sd);
  });

  const dataset: Dataset = {
    channels: spendCols.map((_, c) => ({ id: `ch_${c + 1}`, name: channelNames[c], kind: 'offline' })),
    weeks: T,
    startDate: iso(merged[0].t),
    spend,
    revenue,
    controls,
    controlNames: ctrlCols.map((i) => table.headers[i]),
    holidays: Float64Array.from(merged, (x) => (holidayWeek(x.t) ? 1 : 0)),
  };
  return { dataset, channelNames, outcome, errors, warnings, rowsUsed: T };
}

/** Writes a Dataset as a CSV in the template's shape. */
export function datasetToCsv(ds: Dataset, names: string[] = ds.channels.map((c) => c.id)): string {
  const head = ['date', 'revenue', ...names.map((n) => `spend_${n.toLowerCase().replace(/\s+/g, '_')}`), ...ds.controlNames.map((n) => (n.startsWith('ctrl_') ? n : `ctrl_${n}`))];
  const start = Date.parse(ds.startDate);
  const lines = [head.join(',')];
  for (let t = 0; t < ds.weeks; t++) {
    lines.push([iso(start + t * 7 * DAY), Math.round(ds.revenue[t]), ...ds.spend.map((s) => Math.round(s[t])), ...ds.controls.map((c) => c[t].toFixed(3))].join(','));
  }
  return lines.join('\n') + '\n';
}

export const CSV_TEMPLATE =
  'date,revenue,spend_tv,spend_search,spend_social,ctrl_price\n' +
  '2025-01-06,182000,12000,8000,6500,19.99\n' +
  '2025-01-13,176500,11000,8200,6400,19.99\n' +
  '2025-01-20,190250,12500,7900,7000,18.99\n';
