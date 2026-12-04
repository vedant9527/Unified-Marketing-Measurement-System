import { scaleLinear } from '@visx/scale';
import { useState } from 'react';
import { pct, usd } from '../lib/format.ts';
import { ChartSummary, channelColor, Tooltip, useWidth, type TipState } from './primitives.tsx';

interface Props {
  channels: { id: string; name: string }[];
  current: number[];
  plan: number[];
  lo: number[];
  hi: number[];
}

/**
 * Current vs planned weekly spend per channel. Hollow dot = now, solid = plan,
 * small ticks = the ±30% caps. Values are weekly dollars.
 */
export function Dumbbell({ channels, current, plan, lo, hi }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(360);
  const [tip, setTip] = useState<TipState | null>(null);
  const labelW = Math.min(76, width * 0.22);
  const valueW = 52;
  const rowH = 36;
  const top = 8;
  const h = top + channels.length * rowH + 22;
  const max = Math.max(...hi, ...plan) * 1.05;
  const x = scaleLinear({ domain: [0, max], range: [labelW, width - valueW] });

  return (
    <div ref={ref} className="relative w-full">
      <svg width={width} height={h} role="img" aria-label="Current and planned weekly spend by channel">
        {x.ticks(4).map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={top} y2={h - 18} stroke="var(--rule)" />
            <text x={x(t)} y={h - 4} textAnchor="middle" className="fill-muted text-[11px]">
              {usd(t)}
            </text>
          </g>
        ))}
        {channels.map((c, i) => {
          const y = top + i * rowH + rowH / 2;
          const col = channelColor(c.id);
          const shift = current[i] > 0 ? plan[i] / current[i] - 1 : 0;
          return (
            <g
              key={c.id}
              onPointerMove={(e) => {
                const r = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect();
                setTip({
                  x: e.clientX - r.left,
                  y: e.clientY - r.top,
                  content: (
                    <>
                      <strong>{c.name}</strong>: {usd(current[i])} → {usd(plan[i])} a week ({pct(shift)}). Allowed {usd(lo[i])}–{usd(hi[i])}.
                    </>
                  ),
                });
              }}
              onPointerLeave={() => setTip(null)}
            >
              <rect x={0} y={y - rowH / 2} width={width} height={rowH} fill="transparent" />
              <text x={0} y={y + 4} className="fill-ink text-[12.5px]">
                {c.name}
              </text>
              {/* caps */}
              <line x1={x(lo[i])} x2={x(lo[i])} y1={y - 6} y2={y + 6} stroke="var(--faint)" strokeWidth={1.5} />
              <line x1={x(hi[i])} x2={x(hi[i])} y1={y - 6} y2={y + 6} stroke="var(--faint)" strokeWidth={1.5} />
              <line x1={x(lo[i])} x2={x(hi[i])} y1={y} y2={y} stroke="var(--rule)" strokeWidth={1.5} />
              <line className="t-ui" x1={x(current[i])} x2={x(plan[i])} y1={y} y2={y} stroke={col} strokeWidth={2.5} />
              <circle cx={x(current[i])} cy={y} r={5.5} fill="var(--paper)" stroke={col} strokeWidth={2} />
              <circle className="t-ui" cx={x(plan[i])} cy={y} r={5.5} fill={col} stroke="var(--paper)" strokeWidth={2} />
              <text x={width} y={y + 4} textAnchor="end" className="fill-ink num text-[12.5px]">
                {Math.abs(shift) < 0.005 ? '±0%' : pct(shift)}
              </text>
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} width={width} />
      <ChartSummary>
        {channels.map((c, i) => `${c.name}: ${usd(current[i])} to ${usd(plan[i])} a week.`).join(' ')}
      </ChartSummary>
    </div>
  );
}
