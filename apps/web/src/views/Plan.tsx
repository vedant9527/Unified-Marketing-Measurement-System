import { useState } from 'react';
import { Dumbbell } from '../charts/Dumbbell.tsx';
import { SatCurve } from '../charts/SatCurve.tsx';
import { channelColor } from '../charts/primitives.tsx';
import { answerKeyDelta } from '../lib/answerKey.ts';
import { useMemoData, useResults } from '../lib/data.ts';
import { usePlan } from '../lib/engine.ts';
import { pct, share, usd } from '../lib/format.ts';
import { SCENARIOS, type ScenarioId } from '../lib/url.ts';
import { AnalystCard } from './Analyst.tsx';
import { Copilot } from './Copilot.tsx';

interface Props {
  scenario: ScenarioId;
  calibrated: boolean;
  budgetPct: number;
  shifts: number[] | null;
  onChange: (p: Partial<{ s: ScenarioId; cal: boolean; b: number; a: number[] | null }>) => void;
}

export function Plan({ scenario, calibrated, budgetPct, shifts, onChange }: Props) {
  const { data, error } = useResults();
  const memo = useMemoData();
  const [frozen, setFrozen] = useState<boolean[]>([false, false, false, false, false, false]);
  const [advanced, setAdvanced] = useState(Boolean(shifts));
  const { result, busy, error: werr } = usePlan({ scenario, calibrated, totalPct: budgetPct, frozen, shifts });

  if (error) return <p className="p-6">Could not load results: {error}</p>;
  const sc = data?.scenarios.find((s) => s.id === scenario);
  const fit = sc ? (calibrated ? sc.fits.calibrated : sc.fits.uncalibrated) : null;
  const plan = result?.plan ?? fit?.recommended;
  const x0 = result?.x0 ?? sc?.spend.weekly;

  // simulated answer key for this plan (interpolated on the exported true curves)
  const trueDelta = sc && plan && x0 && fit ? answerKeyDelta(sc, fit, x0, plan) : null;
  const W0 = x0?.reduce((a, b) => a + b, 0) ?? 0;

  return (
    <section className="mx-auto max-w-5xl px-4 pb-16 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] tracking-tight">Plan</h1>
          <p className="text-[14px] text-muted">Move weekly budget between channels. Each channel stays within ±30% of today’s level, scaled with the total budget the slider sets.</p>
        </div>
        <ScenarioPicker value={scenario} onChange={(s) => onChange({ s })} names={data?.scenarios.map((s) => s.name)} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        <div className="space-y-5">
          {sc && fit && plan && x0 && (
            <Copilot
              sc={sc}
              fit={fit}
              calibrated={calibrated}
              budgetPct={budgetPct}
              frozen={frozen}
              x0={x0}
              currentPlan={plan}
              currentP50={result?.move.deltaPct.p50 ?? null}
              onApply={(a, b) => {
                setAdvanced(true);
                onChange({ a, b });
              }}
            />
          )}
          <div className="rounded-lg border border-rule p-4">
            <label htmlFor="budget" className="flex items-baseline justify-between text-[14px]">
              <span className="font-medium">Total weekly budget</span>
              <span className="num">
                {usd((W0 * budgetPct) / 100)} <span className="text-muted">({budgetPct}% of today)</span>
              </span>
            </label>
            <input
              id="budget"
              type="range"
              min={70}
              max={130}
              step={1}
              value={budgetPct}
              aria-valuetext={`${usd((W0 * budgetPct) / 100)} a week, ${budgetPct}% of today`}
              onChange={(e) => onChange({ b: Number(e.target.value) })}
              className="w-full"
            />
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px]">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={calibrated} onChange={(e) => onChange({ cal: e.target.checked })} className="h-4 w-4 accent-[var(--ink)]" />
                Use lift-test results
              </label>
              <button
                onClick={() => {
                  setAdvanced(false);
                  onChange({ a: null });
                }}
                className={`t-ui min-h-[40px] rounded-md px-3 font-medium ${shifts ? 'border border-ink' : 'bg-ink text-paper'}`}
              >
                Find a better budget
              </button>
              <button onClick={() => setAdvanced(!advanced)} aria-expanded={advanced} className="min-h-[40px] text-muted underline underline-offset-4 hover:text-ink">
                Advanced
              </button>
            </div>
            {advanced && sc && (
              <div className="mt-4 space-y-2 border-t border-rule pt-3">
                <p className="text-[12.5px] text-muted">Set your own shifts (the total still matches the budget) or lock a channel, for example one that is mid-test.</p>
                {sc.channels.map((c, i) => (
                  <div key={c.id} className="grid grid-cols-[72px_1fr_44px_56px] items-center gap-2 text-[13px]">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: channelColor(c.id) }} aria-hidden />
                      {c.name}
                    </span>
                    <input
                      type="range"
                      min={-30}
                      max={30}
                      step={5}
                      disabled={frozen[i]}
                      value={shifts?.[i] ?? Math.round(((plan?.[i] ?? 1) / (x0?.[i] ?? 1) - 1) * 100)}
                      aria-label={`${c.name} shift`}
                      onChange={(e) => {
                        const base = shifts ?? sc.channels.map((_, k) => Math.round(((plan?.[k] ?? 1) / (x0?.[k] ?? 1) - 1) * 100));
                        const next = base.slice();
                        next[i] = Number(e.target.value);
                        onChange({ a: next });
                      }}
                    />
                    <span className="num text-right">{shifts ? `${shifts[i] > 0 ? '+' : ''}${shifts[i]}%` : 'auto'}</span>
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={frozen[i]}
                        onChange={(e) => setFrozen(frozen.map((f, k) => (k === i ? e.target.checked : f)))}
                        className="h-4 w-4 accent-[var(--ink)]"
                      />
                      Lock
                    </label>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div aria-live="polite" className={`t-ui ${busy ? 'opacity-60' : ''}`}>
            {result ? (
              <>
                <p className="font-display text-[22px] leading-snug">
                  Projected change in revenue from ads: <strong>{pct(result.move.deltaPct.p50)}</strong>{' '}
                  <span className="text-muted">
                    (90% range {pct(result.move.deltaPct.p05)} to {pct(result.move.deltaPct.p95)})
                  </span>
                </p>
                <p className="mt-1 text-[14px] text-muted">
                  {usd(result.move.delta.p50)} a week · raises revenue in {share(result.move.pLift)} of bootstrap draws
                  {trueDelta !== null && <> · under the simulation&rsquo;s true curves: {pct(trueDelta)}</>}
                </p>
                {budgetPct !== 100 && (
                  <p className="mt-1 text-[13.5px] text-muted">
                    {budgetPct > 100 ? 'This includes' : 'This reflects'} {usd(Math.abs((W0 * (budgetPct - 100)) / 100))} a week {budgetPct > 100 ? 'more' : 'less'} spend.
                    Net of that change in spend: <strong className="font-medium text-ink">{usd(result.move.delta.p50 - (W0 * (budgetPct - 100)) / 100)}</strong> a week.
                  </p>
                )}
              </>
            ) : (
              <p className="text-muted">{werr ? `Engine error: ${werr}` : 'Running the optimizer…'}</p>
            )}
          </div>

          {sc && plan && x0 && result && (
            <Dumbbell channels={sc.channels} current={x0} plan={plan} lo={result.lo} hi={result.hi} />
          )}
          <AnalystCard memo={memo?.scenarios[scenario]?.[calibrated ? 'calibrated' : 'uncalibrated']} />
        </div>

        <div>
          <h2 className="text-[12px] font-medium uppercase tracking-wider text-muted">Saturation curves · weekly revenue from weekly spend</h2>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-2">
            {sc && fit && plan && x0
              ? sc.channels.map((c, i) => (
                  <SatCurve key={c.id} channel={c.id} name={c.name} band={fit.curves[i]} truth={sc.truth.curves[i]} current={x0[i]} plan={plan[i]} />
                ))
              : null}
          </div>
          <p className="mt-3 text-[12px] text-muted">
            Band: model 90% range. Solid line: model median. Dashed: simulated answer key. Hollow dot: today. Solid dot: plan.
          </p>
        </div>
      </div>
    </section>
  );
}

export function ScenarioPicker({ value, onChange, names }: { value: ScenarioId; onChange: (s: ScenarioId) => void; names?: string[] }) {
  return (
    <label className="flex items-center gap-2 text-[14px]">
      <span className="text-muted">Scenario</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as ScenarioId)}
        className="min-h-[40px] rounded-md border border-rule bg-paper px-2 text-ink"
      >
        {SCENARIOS.map((s, i) => (
          <option key={s} value={s}>
            {names?.[i] ?? s}
          </option>
        ))}
      </select>
    </label>
  );
}
