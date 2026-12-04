import type { ReactNode } from 'react';
import { useCoverage, type Coverage } from '../lib/data.ts';
import { share } from '../lib/format.ts';
import type { View } from '../lib/url.ts';

const NAMES: Record<string, string> = {
  'clean-room': 'Clean Room',
  'brand-harvest': 'Brand Harvest',
  'slow-burn': 'Slow Burn',
  twins: 'Twins',
  'demand-mirage': 'Demand Mirage',
};

function Item({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="border-t border-rule py-5">
      <h2 className="font-display text-[20px] leading-snug tracking-tight">{title}</h2>
      <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink/90">{children}</div>
    </li>
  );
}

function CoverageTable({ c }: { c: Coverage }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-[13.5px] num">
        <caption className="sr-only">Coverage of the simulated answer key and budget-move results, by brand</caption>
        <thead className="text-muted">
          <tr className="border-b border-rule">
            <th className="py-2 pr-3 font-medium">Brand</th>
            <th className="py-2 pr-3 font-medium">ROAS range covers answer key</th>
            <th className="py-2 pr-3 font-medium">With lift test</th>
            <th className="py-2 pr-3 font-medium">Budget move raised revenue</th>
            <th className="py-2 font-medium">Share of best gain captured</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(c.scenarios).map(([id, s]) => (
            <tr key={id} className="border-b border-rule/60">
              <td className="py-2 pr-3">{NAMES[id] ?? id}</td>
              <td className="py-2 pr-3">{share(s.uncalibrated.roas)}</td>
              <td className="py-2 pr-3">{share(s.calibrated.roas)}</td>
              <td className="py-2 pr-3">{share(s.move.trueGainShare)}</td>
              <td className="py-2">{share(s.move.capturedShare)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[12.5px] text-muted">
        {c.seeds} seeds per brand, {c.draws} bootstrap draws per fit. A 90% range should cover the answer key about 90% of the time.
      </p>
    </div>
  );
}

/** What this lab cannot tell you. Kept in plain language and linked from every view. */
export function Limitations({ onView }: { onView: (v: View) => void }) {
  const c = useCoverage();
  const dm = c?.scenarios['demand-mirage'];
  const sb = c?.scenarios['slow-burn'];
  const searchIdx = dm?.roasByChannel.channels.indexOf('search') ?? -1;

  return (
    <article className="mx-auto max-w-3xl px-4 pb-16 pt-8">
      <h1 className="font-display text-[32px] leading-tight tracking-tight">Limitations</h1>
      <p className="mt-3 text-[16px] leading-relaxed text-muted">
        Overclaim is a teaching instrument. It shows how measurement methods behave when you know the right answer. Here is what it does not show.
      </p>

      <ul className="mt-6">
        <Item title="The answer key only exists for simulated brands">
          <p>
            Every grade on this site compares a method against a simulation whose true ad effect was written into the code. Real businesses have no such
            key. When you bring real data, you get ranges and a plan, never a grade.
          </p>
          <p>
            The same person wrote the simulator and the model. The simulator deliberately breaks the model&rsquo;s assumptions (a different carryover
            shape, a different saturation curve, drifting effects, autocorrelated noise, a level shift), but it cannot contain the surprises real data
            holds.
          </p>
        </Item>

        <Item title="A media mix model reads patterns, not experiments">
          <p>
            The model learns how sales move with spend. If spend moves because demand moved, the model credits the ads for the demand. In the Demand
            Mirage brand, search budgets chase demand, and the uncalibrated Search range
            {dm && searchIdx >= 0 ? <> covers the answer key in only {share(dm.roasByChannel.uncalibrated[searchIdx])} of seeds</> : <> usually misses the answer key</>}.
            Adding a lift test brings that
            {dm && searchIdx >= 0 ? <> to {share(dm.roasByChannel.calibrated[searchIdx])}</> : <> back up</>}. Only experiments show what the ads caused;
            the model alone shows association.
          </p>
          <p>
            The budget move inherits this. In Demand Mirage the recommended move raised simulated revenue in {dm ? share(dm.move.trueGainShare) : 'a minority'} of
            seeds. That brand is on the site to show the failure, not hidden from it.
          </p>
        </Item>

        <Item title="Coverage is close to the target, not at it everywhere">
          <p>
            The 90% ranges cover the answer key less often than 90% for brands with long carryover or spend that chases demand
            {sb ? <> (Slow Burn: {share(sb.uncalibrated.roas)} before the lift test)</> : null}. The full table is below and is regenerated on every
            engine change.
          </p>
          {c ? <CoverageTable c={c} /> : <p className="text-muted">Loading coverage…</p>}
        </Item>

        <Item title="Short tests cannot pin down long carryover">
          <p>
            The simulated geo holdout runs six weeks plus a four-week cooldown. For a channel like TV, whose effect lingers for months, that window sees
            only part of the total. In some seeds, adding the test widens the TV range instead of narrowing it. The Lab says so when it happens. Longer or
            repeated tests are the usual fix.
          </p>
        </Item>

        <Item title="Projections run hotter than results">
          <p>
            The optimizer picks the plan that looks best on the model&rsquo;s own curves, so it tends to pick plans where the model is too optimistic. Across
            seeds, the median projection is above the median simulated result in every brand. Treat the projected change as an upper-leaning estimate and the
            90% range as the honest summary. Moves are capped at ±30% per channel for this reason.
          </p>
        </Item>

        <Item title="Ranges come from resampling, not a full probabilistic model">
          <p>
            Intervals are moving-block bootstrap ranges with hyperparameters re-tuned on every draw. They reflect sampling noise and tuning choices. They do
            not reflect uncertainty about the model&rsquo;s form, which is often the larger error.
          </p>
        </Item>

        <Item title="Simulated lift tests are cleaner than real ones">
          <p>
            Each simulated test has a known standard error and no spillover between regions. Real geo tests suffer from imperfect matching, spillover and
            shifting baselines. The value of a test counts only revenue given up in the holdout regions, not the operational cost of running it.
          </p>
        </Item>

        <Item title="Platform and last-click numbers are stylized">
          <p>
            Platform-reported credit is simulated as an inflated share of the true effect plus a share of sales that would have happened anyway. Last-click
            credits digital channels for tracked conversions. Real platforms differ in how much they over-claim; the exact numbers here are assumptions.
          </p>
        </Item>

        <Item title="Your data is fitted, not graded">
          <p>
            An uploaded file gets ranges, a capped plan and a test ranking from a quicker fit (fewer resampling draws, a narrower search). There is no
            answer key for real data and no way to add lift tests to an upload yet, so everything above about models without tests applies in full.
          </p>
        </Item>

        <Item title="The live analyst explains; it does not calculate">
          <p>
            The analyst can only cite numbers already in the results, through placeholders that a validator checks before anything is shown. It cannot
            answer &ldquo;what if&rdquo; questions; the Plan tab does that. The checks catch stray numbers, unknown channels and banned wording, not every
            misleading sentence. On the free tier it is sometimes off, and the saved memos stand in.
          </p>
        </Item>
      </ul>

      <p className="mt-8 text-[14px] text-muted">
        The engine, simulator and coverage report are open source. A separate Python check in the repository verifies the transforms, the solver and the first story card.{' '}
        <button className="underline underline-offset-2 hover:text-ink" onClick={() => onView('lab')}>
          Open the Lab
        </button>
      </p>
    </article>
  );
}
