import { useState } from 'react';
import type { ScenarioMemo } from '../lib/data.ts';

/** The analyst memo: written with placeholders, checked so every number comes from the model, then filled in. */
export function AnalystCard({ memo }: { memo: ScenarioMemo | undefined }) {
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
    </section>
  );
}
