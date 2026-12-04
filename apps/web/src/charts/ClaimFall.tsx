import { scaleLinear } from '@visx/scale';
import { useEffect, useState } from 'react';
import { usd } from '../lib/format.ts';
import { ChartSummary, Diamond, HatchDef, Tooltip, useWidth, type TipState } from './primitives.tsx';

interface Props {
  claimed: number;
  truth: number;
  model: { p05: number; p25: number; p50: number; p75: number; p95: number };
  /** Play the fall when the card is on screen. */
  active: boolean;
}

/**
 * Card 1. The platforms' claim (hatched) falls to the simulated answer key
 * (solid); the gap is the only vermilion on the page. Beside it, the model's
 * 90% and 50% ranges with the answer key as a hollow diamond.
 */
export function ClaimFall({ claimed, truth, model, active }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(360);
  const [fallen, setFallen] = useState(false);
  const [tip, setTip] = useState<TipState | null>(null);
  useEffect(() => {
    if (!active) return;
    const t = window.setTimeout(() => setFallen(true), 450);
    return () => window.clearTimeout(t);
  }, [active]);

  const h = 280;
  const top = 34;
  const bottom = h - 30;
  const max = Math.max(claimed, model.p95) * 1.08;
  const y = scaleLinear({ domain: [0, max], range: [bottom, top] });
  const colW = Math.min(110, width * 0.26);
  const x1 = width * 0.12;
  const x2 = width * 0.62;
  const barTop = fallen ? y(truth) : y(claimed);

  return (
    <div ref={ref} className="relative w-full">
      <svg width={width} height={h} role="img" aria-label="Claimed versus simulated revenue from digital ads">
        <defs>
          <HatchDef id="hatch-ink" color="var(--ink)" />
        </defs>
        {/* baseline */}
        <line x1={0} x2={width} y1={bottom} y2={bottom} stroke="var(--rule)" />
        {/* claimed: hatched outline, stays as a ghost */}
        <rect x={x1} y={y(claimed)} width={colW} height={bottom - y(claimed)} fill="url(#hatch-ink)" stroke="var(--ink)" strokeWidth={1.5} rx={4} opacity={0.55} />
        {/* the gap */}
        <rect
          className="t-fall"
          x={x1}
          y={y(claimed)}
          width={colW}
          height={Math.max(0, y(truth) - y(claimed))}
          fill="var(--gap)"
          opacity={fallen ? 0.9 : 0}
          rx={4}
          onPointerMove={(e) => setTip({ x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, content: <>Over-claim: {usd(claimed - truth)}</> })}
          onPointerLeave={() => setTip(null)}
        />
        {/* solid bar: starts at the claim, falls to the answer key */}
        <rect className="t-fall" x={x1 + 6} y={barTop} width={colW - 12} height={bottom - barTop} fill="var(--ink)" rx={4} />
        <text x={x1 + colW / 2} y={y(claimed) - 10} textAnchor="middle" className="fill-ink text-[13px] font-medium">
          {usd(claimed)} claimed
        </text>
        <text
          x={x1 + colW / 2}
          y={Math.min(bottom - 8, y(truth) + 18)}
          textAnchor="middle"
          className="t-fall text-[13px] font-medium"
          fill="var(--paper)"
          opacity={fallen ? 1 : 0}
        >
          {usd(truth)}
        </text>
        <text x={x1 + colW / 2} y={h - 8} textAnchor="middle" className="fill-muted text-[12px]">
          Platforms vs answer key
        </text>

        {/* model range, vertical */}
        <VerticalBand x={x2 + colW / 2} y={y} model={model} />
        <Diamond x={x2 + colW / 2} y={y(truth)} />
        <text x={x2 + colW / 2 + 22} y={y(model.p95) + 4} className="fill-muted text-[12px]">
          {usd(model.p95)}
        </text>
        <text x={x2 + colW / 2 + 22} y={y(model.p05) + 4} className="fill-muted text-[12px]">
          {usd(model.p05)}
        </text>
        <text x={x2 + colW / 2} y={h - 8} textAnchor="middle" className="fill-muted text-[12px]">
          Our model, 90% range
        </text>
        {/* hover target over the band */}
        <rect
          x={x2}
          y={y(model.p95) - 6}
          width={colW}
          height={y(model.p05) - y(model.p95) + 12}
          fill="transparent"
          onPointerMove={(e) =>
            setTip({
              x: e.nativeEvent.offsetX,
              y: e.nativeEvent.offsetY,
              content: (
                <>
                  Model 90% range {usd(model.p05)} to {usd(model.p95)} (median {usd(model.p50)}). Diamond: answer key {usd(truth)}.
                </>
              ),
            })
          }
          onPointerLeave={() => setTip(null)}
        />
      </svg>
      <Tooltip tip={tip} width={width} />
      <ChartSummary>
        Platforms reported {usd(claimed)}. The simulated answer key is {usd(truth)}. The model&rsquo;s 90% range is {usd(model.p05)} to {usd(model.p95)}.
      </ChartSummary>
    </div>
  );
}

function VerticalBand({ x, y, model }: { x: number; y: (v: number) => number; model: Props['model'] }) {
  const w = 16;
  return (
    <g>
      <rect x={x - w / 2} y={y(model.p95)} width={w} height={y(model.p05) - y(model.p95)} rx={w / 2} fill="var(--ink)" opacity={0.18} />
      <rect x={x - w / 2} y={y(model.p75)} width={w} height={y(model.p25) - y(model.p75)} rx={w / 2} fill="var(--ink)" opacity={0.45} />
      <line x1={x - w / 2 - 4} x2={x + w / 2 + 4} y1={y(model.p50)} y2={y(model.p50)} stroke="var(--ink)" strokeWidth={2.5} strokeLinecap="round" />
    </g>
  );
}

