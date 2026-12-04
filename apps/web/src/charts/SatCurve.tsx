import { scaleLinear } from '@visx/scale';
import { useState } from 'react';
import { usd } from '../lib/format.ts';
import { ChartSummary, channelColor, Tooltip, useWidth, type TipState } from './primitives.tsx';

interface Props {
  channel: string;
  name: string;
  band: { x: number[]; p05: number[]; p25?: number[]; p50: number[]; p75?: number[]; p95: number[] };
  truth?: number[];
  current: number;
  plan: number;
}

/**
 * One channel's saturation curve: weekly revenue from weekly spend. Band is
 * the model's 90% range, line its median, dashed ink the simulated answer key.
 */
export function SatCurve({ channel, name, band, truth, current, plan }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(200);
  const [tip, setTip] = useState<TipState | null>(null);
  const h = 128;
  const pad = { l: 4, r: 4, t: 22, b: 18 };
  const col = channelColor(channel);
  const maxY = Math.max(...band.p95, ...(truth ?? [0])) * 1.05 || 1;
  const x = scaleLinear({ domain: [0, band.x[band.x.length - 1]], range: [pad.l, width - pad.r] });
  const y = scaleLinear({ domain: [0, maxY], range: [h - pad.b, pad.t] });
  const line = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(band.x[i])},${y(v)}`).join('');
  const area = `${band.p95.map((v, i) => `${i ? 'L' : 'M'}${x(band.x[i])},${y(v)}`).join('')}${band.p05
    .map((_, k) => {
      const i = band.p05.length - 1 - k;
      return `L${x(band.x[i])},${y(band.p05[i])}`;
    })
    .join('')}Z`;
  const interp = (vals: number[], xv: number) => {
    const xs = band.x;
    for (let i = 1; i < xs.length; i++)
      if (xv <= xs[i]) {
        const f = (xv - xs[i - 1]) / (xs[i] - xs[i - 1] || 1);
        return vals[i - 1] + f * (vals[i] - vals[i - 1]);
      }
    return vals[vals.length - 1];
  };

  return (
    <div ref={ref} className="relative w-full">
      <svg
        width={width}
        height={h}
        role="img"
        aria-label={`${name} saturation curve`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const xv = Math.max(0, x.invert(e.clientX - r.left));
          setTip({
            x: e.clientX - r.left,
            y: e.clientY - r.top,
            content: (
              <>
                {usd(xv)}/wk spend → model {usd(interp(band.p50, xv))}/wk (90% range {usd(interp(band.p05, xv))}–{usd(interp(band.p95, xv))})
                {truth && (
                  <>
                    <br />
                    Answer key: {usd(interp(truth, xv))}/wk
                  </>
                )}
              </>
            ),
          });
        }}
        onPointerLeave={() => setTip(null)}
      >
        <text x={0} y={13} className="fill-ink text-[12.5px] font-medium">
          {name}
        </text>
        <line x1={pad.l} x2={width - pad.r} y1={h - pad.b} y2={h - pad.b} stroke="var(--rule)" />
        <path d={area} fill={col} opacity={0.2} />
        <path d={line(band.p50)} fill="none" stroke={col} strokeWidth={2} />
        {truth && <path d={line(truth)} fill="none" stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="3 3" />}
        <line x1={x(current)} x2={x(current)} y1={pad.t} y2={h - pad.b} stroke="var(--faint)" strokeWidth={1} />
        <circle cx={x(current)} cy={y(interp(band.p50, current))} r={4.5} fill="var(--paper)" stroke={col} strokeWidth={2} />
        <circle className="t-ui" cx={x(plan)} cy={y(interp(band.p50, plan))} r={4.5} fill={col} stroke="var(--paper)" strokeWidth={1.5} />
        <text x={pad.l} y={h - 4} className="fill-muted text-[10.5px]">
          $0
        </text>
        <text x={width - pad.r} y={h - 4} textAnchor="end" className="fill-muted text-[10.5px]">
          {usd(band.x[band.x.length - 1])}/wk
        </text>
      </svg>
      <Tooltip tip={tip} width={width} />
      <ChartSummary>
        {name}: at {usd(current)} a week the model expects {usd(interp(band.p50, current))} a week in revenue.
      </ChartSummary>
    </div>
  );
}
