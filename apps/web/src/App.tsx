import { useEffect, useState } from 'react';
import { formatFact, resultsSchema, type Results } from '@overclaim/mmm-core';

const usd = (v: number) => formatFact({ value: v, unit: 'usd' });
const pct = (v: number) => formatFact({ value: v, unit: 'pct' });

/** P0 placeholder: shows the engine's story numbers. The real story and sandbox arrive in P1. */
export function App() {
  const [data, setData] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/data/results.json')
      .then((r) => r.json())
      .then((j) => setData(resultsSchema.parse(j)))
      .catch((e: unknown) => setError(String(e)));
  }, []);

  if (error) return <p>Could not load results: {error}</p>;
  if (!data) return <p>Loading…</p>;
  const { card1, card3, card4 } = data.story;
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 720, margin: '3rem auto', padding: '0 1rem', lineHeight: 1.5 }}>
      <h1>Overclaim</h1>
      <p>Engine preview. The story and sandbox are built in the next phase.</p>
      <ul>
        <li>
          Platforms reported {usd(card1.claimed)} of digital revenue. The simulated answer key: {usd(card1.truth)}. Model 90% range:{' '}
          {usd(card1.model.p05)} to {usd(card1.model.p95)}.
        </li>
        <li>
          Capped budget move: model projects {pct(card3.deltaPct.p50)} ad-driven revenue (90% range {pct(card3.deltaPct.p05)} to{' '}
          {pct(card3.deltaPct.p95)}). Under the simulation&rsquo;s curves: {pct(card3.truePct)}.
        </li>
        <li>
          Test most worth running next: {card4.channel} geo holdout, forgoing about {usd(card4.cost)} of revenue.
        </li>
      </ul>
      <p>
        {data.scenarios.length} scenarios · {data.engine.draws} bootstrap draws each · engine {data.engine.version}
      </p>
    </main>
  );
}
