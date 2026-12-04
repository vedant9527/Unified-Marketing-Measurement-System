import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { StoryResult } from '@overclaim/mmm-core/schema';
import { ClaimFall } from '../charts/ClaimFall.tsx';
import { Dumbbell } from '../charts/Dumbbell.tsx';
import { MethodsDot } from '../charts/MethodsDot.tsx';
import { TestRank } from '../charts/TestRank.tsx';
import { pct, share, usd } from '../lib/format.ts';

interface Props {
  story: StoryResult;
  card: number;
  onCard: (n: number) => void;
  onLab: () => void;
  onPlan: () => void;
  memo?: Record<string, string>;
}

/** The 30-second story: four cards, one chart each. */
export function Story({ story, card, onCard, onLab, onPlan, memo }: Props) {
  const [confounded, setConfounded] = useState(false);
  const touch = useRef<number | null>(null);
  const go = (n: number) => onCard(Math.min(4, Math.max(1, n)));

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea') || (t.closest('button, a') && !t.closest('[role="tab"]'))) return;
      if (e.key === 'ArrowRight') go(card + 1);
      if (e.key === 'ArrowLeft') go(card - 1);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const { card1, card2, card3, card4 } = story;
  const searchName = card2.channel === 'search' ? 'Search' : card2.channel;
  const c2 = confounded ? card2.confounded : card2;
  const top = card4.ranking[0];

  const cards: { headline: ReactNode; body: ReactNode; chart: ReactNode }[] = [
    {
      headline: (
        <>
          In this simulated brand, ad platforms reported <Strong>{usd(card1.claimed)}</Strong> of revenue from digital ads. The built-in answer key:{' '}
          <Strong>{usd(card1.truth)}</Strong>. Our model: {usd(card1.model.p05)}–{usd(card1.model.p95)}.
        </>
      ),
      body: memo?.card1 ?? 'Each platform counts the sales it touched, including sales that would have happened anyway. The answer key only counts the difference the ads made in the simulation.',
      chart: <ClaimFall claimed={card1.claimed} truth={card1.truth} model={card1.model} active={card === 1} />,
    },
    {
      headline: <>Four ways to measure {searchName}. See which lands on the answer key.</>,
      body: confounded
        ? 'Demand Mirage: hidden demand lifts both search spend and sales. The model alone is confidently wrong; the lift test pulls it back to the answer key.'
        : (memo?.card2 ?? 'Platform and last-click numbers sit far to the right of the answer key. The model’s range covers it; adding the lift test narrows it.'),
      chart: (
        <div>
          <div role="group" aria-label="Scenario" className="mb-3 inline-flex rounded-md border border-rule p-0.5 text-[13px]">
            {[
              { v: false, label: 'Brand Harvest' },
              { v: true, label: 'Demand Mirage' },
            ].map((o) => (
              <button
                key={o.label}
                onClick={() => setConfounded(o.v)}
                aria-pressed={confounded === o.v}
                className={`t-ui min-h-[36px] rounded px-3 ${confounded === o.v ? 'bg-ink text-paper' : 'text-muted hover:text-ink'}`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <MethodsDot channel={card2.channel} channelName={searchName} values={c2} />
          <Legend />
        </div>
      ),
    },
    {
      headline: (
        <>
          Same budget, each channel moved at most 30%: the model projects <Strong>{pct(card3.deltaPct.p50)}</Strong> revenue from ads (90% range{' '}
          {pct(card3.deltaPct.p05)} to {pct(card3.deltaPct.p95)}). Under the simulation&rsquo;s true curves: {pct(card3.truePct)}.
        </>
      ),
      body:
        memo?.card3 ??
        `The plan moves spend toward channels with room to grow and away from saturated ones. In ${share(card3.pLift)} of bootstrap draws it raises revenue.`,
      chart: <Dumbbell channels={card3.channels} current={card3.current} plan={card3.plan} lo={card3.lo} hi={card3.hi} />,
    },
    {
      headline: <>A {top ? top.name : ''} geo test is the experiment most worth running next.</>,
      body: card4.showDollars
        ? `It forgoes about ${usd(card4.cost)} of revenue and is expected to be worth ${usd(card4.evsi)} in a better plan.`
        : `It forgoes about ${usd(card4.cost)} of revenue in the held-out geos and narrows the range the most for that cost. No dollar value is claimed: across 50 simulated brands, a test like this paid for itself in only ${share(card4.seedsBeatingCost)} of them.`,
      chart: <TestRank tests={card4.ranking} showDollars={card4.showDollars} limit={4} />,
    },
  ];
  const c = cards[card - 1];

  return (
    <section
      className="mx-auto max-w-2xl px-4 pb-16 pt-6"
      onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touch.current === null) return;
        const dx = e.changedTouches[0].clientX - touch.current;
        if (Math.abs(dx) > 50) go(card + (dx < 0 ? 1 : -1));
        touch.current = null;
      }}
    >
      <div className="mb-4 flex items-center justify-between">
        <div className="flex gap-2" role="tablist" aria-label="Story cards">
          {[1, 2, 3, 4].map((n) => (
            <button
              key={n}
              role="tab"
              aria-selected={card === n}
              aria-label={`Card ${n}`}
              onClick={() => go(n)}
              className="flex h-11 w-7 items-center justify-center"
            >
              <span className={`t-ui block h-2 rounded-full ${card === n ? 'w-6 bg-ink' : 'w-2 bg-faint'}`} />
            </button>
          ))}
        </div>
        <button onClick={onLab} className="min-h-[44px] text-[14px] font-medium underline decoration-faint underline-offset-4 hover:decoration-ink">
          Skip to lab →
        </button>
      </div>

      <article aria-live="polite" key={card}>
        <p className="mb-1 text-[12px] font-medium uppercase tracking-wider text-muted">{card} of 4</p>
        <h1 className="font-display text-[26px] leading-[1.2] tracking-tight sm:text-[32px]">{c.headline}</h1>
        <div className="mt-6">{c.chart}</div>
        <p className="mt-4 text-[15px] leading-relaxed text-muted">{c.body}</p>
      </article>

      <div className="mt-8 flex items-center justify-between gap-3">
        <button
          onClick={() => go(card - 1)}
          disabled={card === 1}
          aria-label="Back"
          className="t-ui min-h-[44px] whitespace-nowrap rounded-md border border-rule px-4 text-[14px] disabled:opacity-40"
        >
          <span aria-hidden="true">←</span>
          <span className={card === 4 ? 'hidden sm:inline' : ''}> Back</span>
        </button>
        {card < 4 ? (
          <button onClick={() => go(card + 1)} className="t-ui min-h-[44px] rounded-md bg-ink px-5 text-[14px] font-medium text-paper">
            Next →
          </button>
        ) : (
          <div className="flex gap-2">
            <button onClick={onPlan} className="t-ui min-h-[44px] whitespace-nowrap rounded-md border border-ink px-4 text-[14px] font-medium">
              Plan a budget
            </button>
            <button onClick={onLab} className="t-ui min-h-[44px] whitespace-nowrap rounded-md bg-ink px-4 text-[14px] font-medium text-paper">
              Open the lab →
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function Strong({ children }: { children: ReactNode }) {
  return <strong className="font-semibold">{children}</strong>;
}

export function Legend() {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
      <li className="flex items-center gap-1.5">
        <svg width="16" height="12" aria-hidden>
          <path d="M8,1 L14,6 L8,11 L2,6 Z" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" />
        </svg>
        Answer key (simulated)
      </li>
      <li className="flex items-center gap-1.5">
        <svg width="26" height="12" aria-hidden>
          <rect x="1" y="3" width="24" height="6" rx="3" fill="var(--muted)" opacity="0.3" />
          <rect x="7" y="3" width="12" height="6" rx="3" fill="var(--muted)" opacity="0.6" />
        </svg>
        Model 50% and 90% range
      </li>
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-full border-[1.5px] border-muted" style={{ background: 'repeating-linear-gradient(45deg, var(--muted) 0 1.5px, transparent 1.5px 4px)' }} />
        Claimed by the platform
      </li>
    </ul>
  );
}
