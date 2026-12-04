import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ScenarioMemo } from '../lib/data.ts';
import { askLive, fallbackNote, getLiveStatus, type AskDone, type LiveStatus } from '../lib/analyst.ts';

const MAX = 300;

type AskState =
  | { phase: 'idle' }
  | { phase: 'thinking'; question: string }
  | { phase: 'answer'; question: string; text: string; done?: AskDone };

/** Free-form questions to the live model, answered only with validated, filled-in text. */
function AskBox({ scenario, calibrated }: { scenario: string; calibrated: boolean }) {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [q, setQ] = useState('');
  const [st, setSt] = useState<AskState>({ phase: 'idle' });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let live = true;
    getLiveStatus().then((s) => live && setStatus(s));
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, []);

  if (!status) return null;
  if (!status.live) return <p className="mt-3 border-t border-rule pt-3 text-[12px] text-muted">{fallbackNote(status.reason ?? 'off')} The saved answers above still work.</p>;

  const busy = st.phase === 'thinking' || (st.phase === 'answer' && !st.done);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const question = q.trim();
    if (question.length < 3 || busy) return;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setSt({ phase: 'thinking', question });
    let text = '';
    try {
      const done = await askLive(
        { question, scenario, calibrated },
        (t) => {
          text += t;
          setSt({ phase: 'answer', question, text });
        },
        ctl.signal,
      );
      setSt({ phase: 'answer', question, text, done });
    } catch {
      /* aborted: a newer question or the view changed */
    }
  };

  return (
    <div className="mt-4 border-t border-rule pt-3">
      <form onSubmit={submit}>
        <label htmlFor="ask" className="text-[12px] font-medium uppercase tracking-wider text-muted">
          Ask about this brand
        </label>
        <textarea
          id="ask"
          value={q}
          onChange={(e) => setQ(e.target.value.slice(0, MAX))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          rows={2}
          maxLength={MAX}
          placeholder="Why does the model trust Search less than its platform does?"
          className="mt-2 w-full resize-none rounded-md border border-rule bg-paper px-3 py-2 text-[14px] leading-snug placeholder:text-muted/70 focus:border-ink focus:outline-none"
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="text-[11.5px] text-muted num" aria-live="off">
            {q.length}/{MAX}
          </span>
          <button
            type="submit"
            disabled={busy || q.trim().length < 3}
            className="t-ui min-h-[36px] rounded-md bg-ink px-3 text-[13px] font-medium text-paper disabled:opacity-40"
          >
            {busy ? 'Checking…' : 'Ask'}
          </button>
        </div>
      </form>

      <div aria-live="polite" className="mt-2">
        {st.phase === 'thinking' && <p className="text-[13px] text-muted">Writing an answer and checking every number against the model&rsquo;s results…</p>}
        {st.phase === 'answer' && st.done?.source === 'saved' ? (
          <p className="text-[13px] leading-relaxed text-muted">
            {fallbackNote(st.done.reason)} The saved answers above cover the common questions.
          </p>
        ) : st.phase === 'answer' ? (
          <>
            <p className="text-[14px] leading-relaxed">{st.text}</p>
            {st.done?.source === 'live' && (
              <p className="mt-1 text-[11.5px] text-muted">Live answer{st.done.model ? ` from ${st.done.model.split('/').pop()}` : ''}. It passed the number and wording check before it was shown.</p>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The analyst memo: written with placeholders, checked so every number comes from the model, then filled in. */
export function AnalystCard({ memo, live }: { memo: ScenarioMemo | undefined; live?: { scenario: string; calibrated: boolean } }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!memo) return null;
  return (
    <section aria-label="Analyst memo" className="rounded-lg border border-rule bg-panel p-4">
      <h2 className="text-[12px] font-medium uppercase tracking-wider text-muted">Analyst memo</h2>
      <p className="mt-2 text-[14.5px] leading-relaxed">{memo.summary}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {memo.chips.map((c, i) => (
          <button
            key={c.question}
            onClick={() => setOpen(open === i ? null : i)}
            aria-expanded={open === i}
            className={`t-ui min-h-[36px] rounded-full border px-3 text-left text-[13px] ${open === i ? 'border-ink bg-ink text-paper' : 'border-rule hover:border-ink'}`}
          >
            {c.question}
          </button>
        ))}
      </div>
      {open !== null && <p className="mt-3 text-[14px] leading-relaxed">{memo.chips[open].answer}</p>}
      <p className="mt-3 text-[11.5px] text-muted">Every number above is filled in from the model&rsquo;s results; the text around it was checked to contain none of its own.</p>
      {live && <AskBox key={`${live.scenario}|${live.calibrated}`} scenario={live.scenario} calibrated={live.calibrated} />}
    </section>
  );
}
