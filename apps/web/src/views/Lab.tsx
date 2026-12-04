import { MethodsDot } from '../charts/MethodsDot.tsx';
import { TestRank } from '../charts/TestRank.tsx';
import { useCoverage, useMemoData, useResults } from '../lib/data.ts';
import { roas, share, usd } from '../lib/format.ts';
import type { ScenarioId } from '../lib/url.ts';
import { AnalystCard } from './Analyst.tsx';
import { ScenarioPicker } from './Plan.tsx';
import { Legend } from './Story.tsx';

interface Props {
  scenario: ScenarioId;
  calibrated: boolean;
  onChange: (p: Partial<{ s: ScenarioId; cal: boolean }>) => void;
}

export function Lab({ scenario, calibrated, onChange }: Props) {
  const { data, error } = useResults();
  const coverage = useCoverage();
  const memo = useMemoData();
  if (error) return <p className="p-6">Could not load results: {error}</p>;
  if (!data) return <p className="p-6 text-muted">Loading the lab…</p>;
  const sc = data.scenarios.find((s) => s.id === scenario)!;
  const fit = calibrated ? sc.fits.calibrated : sc.fits.uncalibrated;
  const test = sc.liftTests[0];
  const testCh = sc.channels.find((c) => c.id === test?.channel);
  const covered = (fitRec: boolean[]) => fitRec.filter(Boolean).length;
  const cov = coverage?.scenarios[scenario];
  const testIdx = sc.channels.findIndex((c) => c.id === test?.channel);
  const widened =
    testIdx >= 0 &&
    sc.fits.calibrated.roas[testIdx].p95 - sc.fits.calibrated.roas[testIdx].p05 > sc.fits.uncalibrated.roas[testIdx].p95 - sc.fits.uncalibrated.roas[testIdx].p05;
  const twins = fit.cannotSeparate.map(([a, b]) => [sc.channels.find((c) => c.id === a)?.name, sc.channels.find((c) => c.id === b)?.name]);

  return (
    <section className="mx-auto max-w-5xl px-4 pb-16 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] tracking-tight">Lab</h1>
          <p className="text-[14px] text-muted">Five simulated brands with a known answer key. Every chart grades a method against it.</p>
        </div>
        <ScenarioPicker value={scenario} onChange={(s) => onChange({ s })} names={data.scenarios.map((s) => s.name)} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_300px]">
        <div>
          <h2 className="font-display text-[22px]">{sc.name}</h2>
          <p className="mt-1 text-[15px] leading-relaxed text-muted">{sc.blurb}</p>

          {test && testCh && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-rule p-3 text-[14px]">
              <button
                onClick={() => onChange({ cal: !calibrated })}
                aria-pressed={calibrated}
                className={`t-ui min-h-[44px] rounded-md px-4 font-medium ${calibrated ? 'border border-ink' : 'bg-ink text-paper'}`}
              >
                {calibrated ? 'Remove lift test' : 'Run lift test'}
              </button>
              <span className="text-muted">
                {testCh.name} geo holdout: {share(test.holdout)} of geos dark for weeks {test.start + 1}–{test.end}, read through {test.cooldown} more weeks. Readout{' '}
                {usd(test.measured)} (90% range {usd(test.lo)}–{usd(test.hi)}); noise-free answer key {usd(test.truth)}.
              </span>
            </div>
          )}

          {twins.length > 0 && (
            <p className="mt-3 rounded-lg border border-ink p-3 text-[14px]">
              <strong>Cannot separate:</strong> {twins.map((p) => p.join(' and ')).join('; ')} spend moves together too closely for the data to split their effects.
              Run a lift test on one of them.
            </p>
          )}
          {calibrated && widened && testCh && (
            <p className="mt-3 text-[13.5px] leading-relaxed text-muted">
              Note: here the test widened {testCh.name}&rsquo;s range instead of narrowing it. A six-week holdout sees only part of a long carryover, so it pins
              down the effect inside the window, not the total. Longer tests, or a second test, are the usual fix.
            </p>
          )}

          <div className="mt-6 grid gap-x-8 gap-y-6 md:grid-cols-2">
            {sc.channels.map((c, i) => (
              <div key={c.id}>
                <h3 className="text-[14px] font-medium">{c.name}</h3>
                <MethodsDot
                  channel={c.id}
                  channelName={c.name}
                  showCalibrated={calibrated}
                  values={{
                    platform: sc.methods.platform.roas[i],
                    lastClick: sc.methods.lastClick.roas[i],
                    mmm: sc.fits.uncalibrated.roas[i],
                    mmmCalibrated: sc.fits.calibrated.roas[i],
                    truth: sc.truth.roas[i],
                  }}
                />
              </div>
            ))}
          </div>
          <Legend />

          <details className="mt-4 text-[13px]">
            <summary className="min-h-[36px] cursor-pointer text-muted hover:text-ink">Show as a table</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="num w-full border-collapse text-left">
                <thead className="text-muted">
                  <tr>
                    {['Channel', 'Answer key', 'Platform', 'Last-click', 'MMM 90% range', 'With lift test'].map((h) => (
                      <th key={h} className="border-b border-rule py-1.5 pr-3 font-normal">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sc.channels.map((c, i) => (
                    <tr key={c.id}>
                      <td className="border-b border-rule py-1.5 pr-3">{c.name}</td>
                      <td className="border-b border-rule pr-3">{roas(sc.truth.roas[i])}</td>
                      <td className="border-b border-rule pr-3">{roas(sc.methods.platform.roas[i])}</td>
                      <td className="border-b border-rule pr-3">{roas(sc.methods.lastClick.roas[i])}</td>
                      <td className="border-b border-rule pr-3">
                        {roas(sc.fits.uncalibrated.roas[i].p05)}–{roas(sc.fits.uncalibrated.roas[i].p95)}
                      </td>
                      <td className="border-b border-rule pr-3">
                        {roas(sc.fits.calibrated.roas[i].p05)}–{roas(sc.fits.calibrated.roas[i].p95)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-muted">ROAS: revenue per $1 of spend over the {sc.weeks} simulated weeks.</p>
            </div>
          </details>

          <h2 className="mt-10 font-display text-[22px]">Which experiment next?</h2>
          <p className="mt-1 text-[14px] text-muted">
            Ranked by the expected value of a better plan minus the revenue forgone in held-out geos (20% of geos, 6 weeks).
          </p>
          <div className="mt-3">
            <TestRank
              tests={fit.tests.map((t) => ({ ...t, name: sc.channels.find((c) => c.id === t.channel)?.name ?? t.channel }))}
              showDollars={false}
            />
          </div>
        </div>

        <aside className="space-y-5">
          <div className="rounded-lg border border-rule p-4">
            <h2 className="text-[12px] font-medium uppercase tracking-wider text-muted">Recovery scorecard</h2>
            <p className="mt-2 text-[14px]">
              Answer key inside the model&rsquo;s 90% range, this brand:
            </p>
            <p className="num mt-1 font-display text-[32px] leading-none">
              {covered(fit.recovery.roas)}/{sc.channels.length}
              <span className="ml-2 align-middle font-sans text-[13px] text-muted">channels</span>
            </p>
            {cov && (
              <p className="mt-3 text-[13px] leading-relaxed text-muted">
                Across {coverage!.seeds} simulated brands like this one: {share(cov.uncalibrated.roas)} of channels covered without a lift test,{' '}
                {share(cov.calibrated.roas)} with one. A well-sized 90% range covers about 90%.
              </p>
            )}
            <p className="mt-2 text-[13px] text-muted">Holdout error (MAPE): {(fit.holdoutMape * 100).toFixed(1)}%</p>
          </div>

          <div className="rounded-lg border border-rule p-4">
            <h2 className="text-[12px] font-medium uppercase tracking-wider text-muted">Model fit · built-in flaws</h2>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[13px] leading-snug">
              {sc.flaws.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>

          <AnalystCard memo={memo?.scenarios[scenario]?.[calibrated ? 'calibrated' : 'uncalibrated']} live={{ scenario, calibrated }} />
        </aside>
      </div>
    </section>
  );
}
