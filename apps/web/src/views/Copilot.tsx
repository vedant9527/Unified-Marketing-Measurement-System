import { useState, type FormEvent } from 'react';
import { parsePhrase, resolveReallocation, type Reallocation, type ResolvedProposal } from '@overclaim/mmm-core/copilot';
import type { FitResult, ScenarioResult } from '@overclaim/mmm-core/schema';
import { channelColor } from '../charts/primitives.tsx';
import { askCopilotLive, getLiveStatus } from '../lib/analyst.ts';
import { answerKeyDelta } from '../lib/answerKey.ts';
import { usePlan } from '../lib/engine.ts';
import { pct, usd } from '../lib/format.ts';

const EXAMPLES = ['Move 10% from TV to Search', 'Cut Print by 20%', 'Raise Social by 10% and keep the total the same'];
const MAX = 300;

type Status =
  | { phase: 'idle' }
  | { phase: 'reading' }
  | { phase: 'proposal'; args: Reallocation; resolved: ResolvedProposal; source: 'phrase' | 'model'; model?: string }
  | { phase: 'none'; reason: string }
  | { phase: 'unread'; live: boolean };

interface Props {
  sc: ScenarioResult;
  fit: FitResult;
  calibrated: boolean;
  budgetPct: number;
  frozen: boolean[];
  x0: number[];
  /** The plan on screen now (recommended or the visitor's own). */
  currentPlan: number[];
  currentP50: number | null;
  onApply: (shifts: number[], budgetPct: number) => void;
}

const SPAN = 30;

/** One channel row: hollow ghost marker for the plan on screen, solid marker for the proposal. */
function ShiftRow({ name, color, now, next }: { name: string; color: string; now: number; next: number }) {
  const W = 140;
  const x = (v: number) => ((Math.max(-SPAN, Math.min(SPAN, v)) + SPAN) / (2 * SPAN)) * (W - 12) + 6;
  const changed = Math.round(now) !== Math.round(next);
  const f = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}%`;
  return (
    <div className={`grid grid-cols-[64px_140px_1fr] items-center gap-2 text-[13px] ${changed ? '' : 'text-muted'}`}>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />
        {name}
      </span>
      <svg width={W} height={16} viewBox={`0 0 ${W} 16`} aria-hidden>
        <line x1={6} x2={W - 6} y1={8} y2={8} stroke="var(--rule)" strokeWidth={2} strokeLinecap="round" />
        <line x1={x(0)} x2={x(0)} y1={3} y2={13} stroke="var(--muted)" strokeWidth={1} />
        {changed && <line x1={x(now)} x2={x(next)} y1={8} y2={8} stroke={color} strokeWidth={2} />}
        <circle cx={x(now)} cy={8} r={4.5} fill="var(--paper)" stroke="var(--muted)" strokeWidth={1.5} />
        <circle cx={x(next)} cy={8} r={4.5} fill={color} stroke="var(--paper)" strokeWidth={2} />
      </svg>
      <span className="num">
        {changed ? (
          <>
            <span className="text-muted">{f(now)}</span> → {f(next)}
          </>
        ) : (
          f(next)
        )}
      </span>
    </div>
  );
}

/** Natural-language budget changes, turned into a proposal the visitor reviews and applies. */
export function Copilot({ sc, fit, calibrated, budgetPct, frozen, x0, currentPlan, currentP50, onApply }: Props) {
  const [text, setText] = useState('');
  const [st, setSt] = useState<Status>({ phase: 'idle' });
  const proposal = st.phase === 'proposal' ? st.resolved : null;
  const preview = usePlan(proposal ? { scenario: sc.id, calibrated, totalPct: proposal.budgetPct, frozen, shifts: proposal.shifts } : null, 'copilot');

  const nowShift = (i: number) => (x0[i] > 0 ? (currentPlan[i] / x0[i] - 1) * 100 : 0);

  const read = async (raw: string) => {
    const q = raw.trim();
    if (q.length < 3) return;
    const show = (args: Reallocation, source: 'phrase' | 'model', model?: string) => {
      const base = { shifts: x0.map((_, i) => Math.round(nowShift(i))), budgetPct };
      const resolved = resolveReallocation(args, x0, sc.channels, base);
      const locked = sc.channels.filter((_, i) => frozen[i] && resolved.shifts[i] !== base.shifts[i]).map((c) => c.name);
      if (locked.length) resolved.notes.push(`${locked.join(' and ')} ${locked.length > 1 ? 'are' : 'is'} locked, so ${locked.length > 1 ? 'their changes are' : 'its change is'} ignored until unlocked.`);
      setSt({ phase: 'proposal', args, resolved, source, model });
    };
    const local = parsePhrase(q, sc.channels);
    if (local) return show(local, 'phrase');
    setSt({ phase: 'reading' });
    const status = await getLiveStatus();
    if (!status.live) return setSt({ phase: 'unread', live: false });
    const r = await askCopilotLive({ question: q, scenario: sc.id, calibrated });
    if (r.source === 'live' && r.kind === 'proposal') return show(r.args, 'model', r.model);
    if (r.source === 'live' && r.kind === 'none') return setSt({ phase: 'none', reason: r.reason });
    setSt({ phase: 'unread', live: true });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void read(text);
  };

  const proposedPlan = preview.result?.plan;
  const keyDelta = proposedPlan ? answerKeyDelta(sc, fit, x0, proposedPlan) : null;

  return (
    <section aria-label="Copilot" className="rounded-lg border border-rule p-4">
      <form onSubmit={submit}>
        <label htmlFor="copilot" className="text-[12px] font-medium uppercase tracking-wider text-muted">
          Describe a budget change
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="copilot"
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MAX))}
            maxLength={MAX}
            placeholder="Move 10% from TV to Search"
            className="min-h-[44px] w-full rounded-md border border-rule bg-paper px-3 text-[14px] placeholder:text-muted/70 focus:border-ink focus:outline-none"
          />
          <button
            type="submit"
            disabled={st.phase === 'reading' || text.trim().length < 3}
            className="t-ui min-h-[44px] shrink-0 rounded-md bg-ink px-4 text-[14px] font-medium text-paper disabled:opacity-40"
          >
            {st.phase === 'reading' ? 'Reading…' : 'Propose'}
          </button>
        </div>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            onClick={() => {
              setText(ex);
              void read(ex);
            }}
            className="t-ui min-h-[32px] rounded-full border border-rule px-2.5 text-[12.5px] text-muted hover:border-ink hover:text-ink"
          >
            {ex}
          </button>
        ))}
      </div>

      <div aria-live="polite">
        {st.phase === 'none' && (
          <p className="mt-3 text-[13.5px] text-muted">That reads as something other than a budget change ({st.reason}). Questions go to the analyst in the Lab.</p>
        )}
        {st.phase === 'unread' && (
          <p className="mt-3 text-[13.5px] text-muted">
            {st.live ? 'The model could not turn that into a budget change.' : 'Without the live model, the Copilot reads short phrases only.'} Try one of the
            examples, for instance &ldquo;shift $500 from Radio to Display&rdquo; or &ldquo;cut TV by 15% and put it into Search&rdquo;.
          </p>
        )}
        {st.phase === 'proposal' && proposal && (
          <div className="mt-4 rounded-md border border-ink/60 bg-panel p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[14px] font-medium">Proposal · changes to the plan on screen</h3>
              <span className="text-[11.5px] text-muted">
                {st.source === 'phrase' ? 'Read from your words in the browser' : `Read by ${st.model?.split('/').pop() ?? 'the model'}`} · nothing changes until you apply it
              </span>
            </div>
            <div className="mt-3 space-y-1.5">
              {sc.channels.map((c, i) => (
                <ShiftRow key={c.id} name={c.name} color={channelColor(c.id)} now={nowShift(i)} next={proposal.shifts[i]} />
              ))}
            </div>
            <p className="mt-2 text-[11.5px] text-muted">Shifts are from today&rsquo;s spend. Hollow marker: the plan on screen. Solid marker: the proposal. Scale runs from −30% to +30%.</p>
            <div className="mt-3 border-t border-rule pt-2 text-[13.5px]">
              <p>
                Total weekly budget: {budgetPct === proposal.budgetPct ? `${budgetPct}% of today (unchanged)` : `${budgetPct}% → ${proposal.budgetPct}% of today`}
              </p>
              {preview.result ? (
                <p className="mt-1">
                  Projected change: <strong>{pct(preview.result.move.deltaPct.p50)}</strong>{' '}
                  <span className="text-muted">
                    (90% range {pct(preview.result.move.deltaPct.p05)} to {pct(preview.result.move.deltaPct.p95)}
                    {currentP50 !== null && <>; plan on screen {pct(currentP50)}</>})
                  </span>
                  {keyDelta !== null && <span className="text-muted"> · under the simulation&rsquo;s true curves: {pct(keyDelta)}</span>}
                  {proposal.budgetPct !== 100 && (
                    <span className="text-muted">
                      {' '}
                      · net of the {proposal.budgetPct > 100 ? 'extra' : 'lower'} spend: {usd(preview.result.move.delta.p50 - (x0.reduce((a, b) => a + b, 0) * (proposal.budgetPct - 100)) / 100)} a week
                    </span>
                  )}
                </p>
              ) : (
                <p className="mt-1 text-muted">{preview.error ? `Engine error: ${preview.error}` : 'Simulating the proposal…'}</p>
              )}
              {proposal.notes.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-[12.5px] text-muted">
                  {proposal.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => {
                  onApply(proposal.shifts, proposal.budgetPct);
                  setSt({ phase: 'idle' });
                  setText('');
                }}
                className="t-ui min-h-[44px] rounded-md bg-ink px-4 text-[14px] font-medium text-paper"
              >
                Apply
              </button>
              <button onClick={() => setSt({ phase: 'idle' })} className="t-ui min-h-[44px] rounded-md border border-rule px-4 text-[14px] hover:border-ink">
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
