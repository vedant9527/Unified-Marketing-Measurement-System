import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { autoMap, buildDataset, CSV_LIMITS, CSV_TEMPLATE, datasetToCsv, parseCsv, type ColumnRole, type CsvFixes, type CsvTable, type Mapping } from '@overclaim/mmm-core/csv';
import { generateScenario } from '@overclaim/mmm-core/generate';
import type { UploadResult } from '@overclaim/mmm-core/upload';
import { Dumbbell } from '../charts/Dumbbell.tsx';
import { fitUpload, type UploadState } from '../lib/engine.ts';
import { pct, share, usd } from '../lib/format.ts';
import type { View } from '../lib/url.ts';

const ROLES: { role: ColumnRole; label: string }[] = [
  { role: 'date', label: 'Date' },
  { role: 'revenue', label: 'Revenue' },
  { role: 'conversions', label: 'Conversions' },
  { role: 'spend', label: 'Spend' },
  { role: 'control', label: 'Control' },
  { role: 'ignore', label: 'Ignore' },
];

const FIX_LABEL: Record<keyof CsvFixes, string> = {
  dropBadDates: 'Drop those rows',
  mergeDuplicates: 'Add up duplicate dates',
  zeroBadNumbers: 'Treat them as zero',
  keepLatest: 'Keep the latest weeks',
};

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** A simulated brand as a CSV, for visitors without data of their own. */
function sampleCsv(): string {
  const s = generateScenario('clean-room', 3);
  return datasetToCsv(s.data, s.data.channels.map((c) => c.name));
}

function Results({ r, outcome, ms }: { r: UploadResult; outcome: 'revenue' | 'conversions'; ms: number }) {
  const conv = outcome === 'conversions';
  const out = (v: number) => (conv ? `${Math.round(v).toLocaleString('en-US')} conversions` : usd(v));
  const perDollar = (v: number) => (conv ? `${(v * 1000).toFixed(1)}` : `$${v.toFixed(2)}`);
  const ranked = [...r.tests].sort((a, b) => b.evsi - b.cost - (a.evsi - a.cost)).slice(0, 3);
  const name = (i: number) => r.channels[i].name;

  return (
    <div className="mt-6 space-y-6">
      <p className="rounded-md border border-rule bg-panel p-3 text-[13.5px] leading-relaxed">
        <strong className="font-medium">Indicative fit.</strong> {r.draws} resampling draws with a reduced hyperparameter search, fitted in {(ms / 1000).toFixed(1)}s in
        this tab. Your data has no answer key, so nothing here is graded: these are ranges and a capped plan, not findings. Average error on held-out
        weeks: {share(r.holdoutMape)}.
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-[13.5px] num">
          <caption className="sr-only">Model estimates for each uploaded channel</caption>
          <thead className="text-muted">
            <tr className="border-b border-rule">
              <th className="py-2 pr-3 font-medium">Channel</th>
              <th className="py-2 pr-3 font-medium">Weekly spend now</th>
              <th className="py-2 pr-3 font-medium">{conv ? 'Conversions per $1K' : 'Revenue per $1'} (90% range)</th>
              <th className="py-2 pr-3 font-medium">Next $1{conv ? 'K' : ''} returns</th>
              <th className="py-2 font-medium">Suggested weekly spend</th>
            </tr>
          </thead>
          <tbody>
            {r.channels.map((c, i) => (
              <tr key={c.id} className="border-b border-rule/60">
                <td className="py-2 pr-3">{c.name}</td>
                <td className="py-2 pr-3">{usd(r.x0[i])}</td>
                <td className="py-2 pr-3">
                  {perDollar(r.roas[i].p50)} <span className="text-muted">({perDollar(r.roas[i].p05)}–{perDollar(r.roas[i].p95)})</span>
                </td>
                <td className="py-2 pr-3">{perDollar(r.mroasMid[i])}</td>
                <td className="py-2">
                  {usd(r.recommended[i])} <span className="text-muted">({pct(r.recommended[i] / Math.max(1e-9, r.x0[i]) - 1)})</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="text-[12px] font-medium uppercase tracking-wider text-muted">Capped budget move, total held</h3>
          <p className="mt-2 font-display text-[20px] leading-snug">
            Projected change: <strong>{pct(r.move.deltaPct.p50)}</strong>{' '}
            <span className="text-muted">
              (90% range {pct(r.move.deltaPct.p05)} to {pct(r.move.deltaPct.p95)})
            </span>
          </p>
          <p className="mt-1 text-[13.5px] text-muted">
            About {out(r.move.delta.p50)} more a week at the middle estimate · gains in {share(r.move.pLift)} of draws. On the simulated brands, projections ran above results in every brand; read
            the range, not the middle.
          </p>
          <div className="mt-3">
            <Dumbbell channels={r.channels} current={r.x0} plan={r.recommended} lo={r.lo} hi={r.hi} />
          </div>
        </div>
        <div>
          <h3 className="text-[12px] font-medium uppercase tracking-wider text-muted">Next test worth running</h3>
          <ol className="mt-2 space-y-2 text-[14px]">
            {ranked.map((t, k) => (
              <li key={t.channel} className="leading-snug">
                {k + 1}. A {name(t.channel)} geo holdout: expected improvement to the next budget decision about {out(t.evsi)}, against about {out(t.cost)} given up
                during the test{t.evsi < t.cost ? ' (less than its cost, so the case is weak)' : ''}.
              </li>
            ))}
          </ol>
          {r.cannotSeparate.length > 0 && (
            <p className="mt-3 text-[13.5px] text-muted">
              {r.cannotSeparate.map(([a, b]) => `${name(a)} and ${name(b)}`).join('; ')}: spend moves together, so the model cannot split their credit. A test on either
              would.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** "Your data" (beta): a weekly CSV, parsed and fitted in the browser. */
export function YourData({ onView }: { onView: (v: View) => void }) {
  const [source, setSource] = useState<string | null>(null);
  const [table, setTable] = useState<CsvTable | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [fixes, setFixes] = useState<CsvFixes>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [fit, setFit] = useState<UploadState>({ phase: 'idle' });
  const cancel = useRef<(() => void) | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const built = useMemo(() => (table && mapping ? buildDataset(table, mapping, fixes) : null), [table, mapping, fixes]);

  // any change to the inputs invalidates a finished fit
  useEffect(() => {
    cancel.current?.();
    setFit({ phase: 'idle' });
  }, [table, mapping, fixes]);
  useEffect(() => () => cancel.current?.(), []);

  const load = (text: string, label: string) => {
    const t = parseCsv(text);
    setSource(label);
    setTable(t);
    setMapping(autoMap(t.headers));
    setFixes({});
    setFileError(null);
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > CSV_LIMITS.bytes) return setFileError(`That file is ${(f.size / 1024 / 1024).toFixed(1)} MB; the limit is 5 MB. Weekly data for ten years is far smaller.`);
    if (!/\.csv$/i.test(f.name) && f.type !== 'text/csv') return setFileError('Please choose a .csv file.');
    load(await f.text(), f.name);
  };

  const useSample = () => load(sampleCsv(), 'Sample: a simulated brand (Clean Room). Its answer key lives in the Lab; here it is treated like your own data.');

  const run = () => {
    if (!built?.dataset) return;
    cancel.current?.();
    cancel.current = fitUpload(built.dataset, setFit);
  };

  return (
    <section className="mx-auto max-w-5xl px-4 pb-16 pt-6">
      <div className="md:hidden">
        <h1 className="font-display text-[28px] tracking-tight">Your data</h1>
        <p className="mt-2 text-[15px] text-muted">Uploading a CSV works on a larger screen. The story, Plan and Lab work here.</p>
        <button onClick={() => onView('story')} className="t-ui mt-4 min-h-[44px] rounded-md bg-ink px-4 text-paper">
          Back to the story
        </button>
      </div>

      <div className="hidden md:block">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[28px] tracking-tight">
              Your data <span className="align-middle text-[13px] font-normal uppercase tracking-wider text-muted">beta</span>
            </h1>
            <p className="max-w-2xl text-[14px] text-muted">
              Weekly revenue (or conversions) and spend by channel. The file is read and fitted in this browser tab and is never uploaded. Real data has no
              answer key, so nothing here is graded.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input ref={inputRef} type="file" accept=".csv,text/csv" onChange={onFile} className="sr-only" id="csv" />
            <button onClick={() => inputRef.current?.click()} className="t-ui min-h-[44px] rounded-md bg-ink px-4 text-[14px] font-medium text-paper">
              Upload weekly CSV
            </button>
            <button onClick={() => download('overclaim-template.csv', CSV_TEMPLATE)} className="t-ui min-h-[44px] rounded-md border border-rule px-3 text-[14px] hover:border-ink">
              Download template
            </button>
            <button onClick={useSample} className="t-ui min-h-[44px] rounded-md border border-rule px-3 text-[14px] hover:border-ink">
              Use sample instead
            </button>
          </div>
        </div>

        <p className="mt-3 text-[12.5px] text-muted">
          Columns: <code>date</code> (one row per week), <code>revenue</code> or <code>conversions</code>, one to eight <code>spend_*</code> columns, optional{' '}
          <code>ctrl_*</code> columns such as price. At least {CSV_LIMITS.minRows} weeks, ideally two years. Up to 5 MB and {CSV_LIMITS.maxRows} weeks.
        </p>

        {fileError && <p className="mt-4 rounded-md border border-ink/50 p-3 text-[14px]">{fileError}</p>}

        {table && mapping && (
          <div className="mt-6">
            <p className="text-[13px] text-muted">
              {source} · {table.rows.length} rows, {table.headers.length} columns
            </p>
            <div className="mt-2 overflow-x-auto rounded-md border border-rule">
              <table className="w-full text-left text-[12.5px] num">
                <caption className="sr-only">Column roles and the first five rows</caption>
                <thead>
                  <tr className="border-b border-rule bg-panel">
                    {table.headers.map((h, i) => (
                      <th key={`${h}-${i}`} className="px-2 py-2 align-top font-medium">
                        <div className="truncate" title={h}>
                          {h || `column ${i + 1}`}
                        </div>
                        <select
                          aria-label={`Role for ${h || `column ${i + 1}`}`}
                          value={mapping.roles[i]}
                          onChange={(e) => setMapping({ roles: mapping.roles.map((r, k) => (k === i ? (e.target.value as ColumnRole) : r)) })}
                          className={`mt-1 min-h-[32px] rounded border bg-paper px-1 text-[12px] ${mapping.roles[i] === 'ignore' ? 'border-rule text-muted' : 'border-ink'}`}
                        >
                          {ROLES.map((r) => (
                            <option key={r.role} value={r.role}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.slice(0, 5).map((row, k) => (
                    <tr key={k} className="border-b border-rule/50 last:border-0">
                      {row.map((v, i) => (
                        <td key={i} className={`px-2 py-1.5 ${mapping.roles[i] === 'ignore' ? 'text-muted/70' : ''}`}>
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {built && (
              <div className="mt-4 space-y-2" aria-live="polite">
                {built.errors.map((e, k) => (
                  <div key={k} className="rounded-md border border-ink/60 p-3 text-[14px]">
                    <p>
                      <strong className="font-medium">Needs a fix:</strong> {e.message}
                    </p>
                    <p className="mt-1 text-muted">{e.help}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {e.fix && (
                        <button onClick={() => setFixes({ ...fixes, [e.fix!]: true })} className="t-ui min-h-[40px] rounded-md bg-ink px-3 text-[13px] text-paper">
                          {FIX_LABEL[e.fix]}
                        </button>
                      )}
                      <button onClick={useSample} className="t-ui min-h-[40px] rounded-md border border-rule px-3 text-[13px] hover:border-ink">
                        Use sample instead
                      </button>
                    </div>
                  </div>
                ))}
                {built.warnings.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-[13px] text-muted">
                    {built.warnings.map((w, k) => (
                      <li key={k}>{w.message}</li>
                    ))}
                  </ul>
                )}
                {built.dataset && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      onClick={run}
                      disabled={fit.phase === 'running'}
                      className="t-ui min-h-[44px] rounded-md bg-ink px-4 text-[14px] font-medium text-paper disabled:opacity-50"
                    >
                      {fit.phase === 'done' ? 'Fit again' : 'Fit the model'}
                    </button>
                    <span className="text-[13px] text-muted">
                      {built.rowsUsed} weeks from {built.dataset.startDate}, {built.channelNames.length} channel{built.channelNames.length > 1 ? 's' : ''}:{' '}
                      {built.channelNames.join(', ')}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div aria-live="polite">
              {fit.phase === 'running' && (
                <p className="mt-4 text-[14px] text-muted">
                  {fit.stage === 'resampling' && fit.total
                    ? `Resampling weeks to measure the range: ${fit.done} of ${fit.total} draws`
                    : 'Fitting the model to your weeks…'}
                </p>
              )}
              {fit.phase === 'error' && <p className="mt-4 text-[14px]">The fit failed: {fit.message}. Try the sample, or check that spend varies over time.</p>}
              {fit.phase === 'done' && built && <Results r={fit.result} outcome={built.outcome} ms={fit.ms} />}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
