import { scaleLinear } from '@visx/scale';
import { useState } from 'react';
import { roas } from '../lib/format.ts';
import { ChartSummary, channelColor, Diamond, HatchDef, RangeBand, Tooltip, useWidth, type TipState } from './primitives.tsx';

type Iv = { p05: number; p25: number; p50: number; p75: number; p95: number };

export interface MethodValues {
  platform: number;
  lastClick: number;
  mmm: Iv;
  mmmCalibrated: Iv;
  truth: number;
}

interface Props {
  channel: string;
  channelName: string;
  values: MethodValues;
  /** Hide the calibrated row (Lab toggle off). */
  showCalibrated?: boolean;
  compact?: boolean;
}

const ROWS = [
  { key: 'platform', label: 'Platform-reported' },
  { key: 'lastClick', label: 'Last-click' },
  { key: 'mmm', label: 'MMM' },
  { key: 'mmmCalibrated', label: 'MMM + lift test' },
] as const;

/**
 * Methods vs the answer key for one channel, in ROAS (revenue per $1 of spend).
 * Point methods are dots (platform claims hatched), MMM rows are nested 50/90
 * ranges, and the answer key is an ink line with a hollow diamond.
 */
export function MethodsDot({ channel, channelName, values, showCalibrated = true, compact = false }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(360);
  const [tip, setTip] = useState<TipState | null>(null);
  const color = channelColor(channel);
  const labelW = compact ? 0 : Math.min(128, width * 0.34);
  const rowH = compact ? 26 : 40;
  const top = compact ? 10 : 22;
  const h = top + ROWS.length * rowH + 22;
  const cap = Math.max(values.truth * 3.2, values.platform, values.lastClick, values.mmmCalibrated.p75, 1) * 1.05;
  const x = scaleLinear({ domain: [0, cap], range: [labelW + 8, width - 14], clamp: true });
  const rowY = (i: number) => top + i * rowH + rowH / 2;
  const over = (v: number) => v > cap;
  const hatchId = `hatch-${channel}-${compact ? 'c' : 'f'}`;

  const show = (e: React.PointerEvent, content: React.ReactNode) => {
    const r = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect();
    setTip({ x: e.clientX - r.left, y: e.clientY - r.top, content });
  };
  const ivText = (label: string, v: Iv) => (
    <>
      {label}: median {roas(v.p50)} per $1, 90% range {roas(v.p05)}–{roas(v.p95)}
    </>
  );

  return (
    <div ref={ref} className="relative w-full">
      <svg width={width} height={h} role="img" aria-label={`${channelName}: four measurement methods against the answer key`}>
        <defs>
          <HatchDef id={hatchId} color={color} />
        </defs>
        {/* recessive grid */}
        {x.ticks(4).map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={top - 4} y2={h - 18} stroke="var(--rule)" />
            <text x={x(t)} y={h - 4} textAnchor="middle" className="fill-muted text-[11px]">
              {roas(t)}
            </text>
          </g>
        ))}
        {ROWS.map((r, i) => {
          if (r.key === 'mmmCalibrated' && !showCalibrated) return null;
          const yy = rowY(i);
          return (
            <g key={r.key}>
              {!compact && (
                <text x={0} y={yy + 4} className="fill-ink text-[12.5px]">
                  {r.label}
                </text>
              )}
              {r.key === 'platform' || r.key === 'lastClick' ? (
                <g onPointerMove={(e) => show(e, <>{r.label}: {roas(values[r.key])} per $1</>)} onPointerLeave={() => setTip(null)}>
                  <circle cx={x(values[r.key])} cy={yy} r={14} fill="transparent" />
                  <circle
                    cx={x(values[r.key])}
                    cy={yy}
                    r={6}
                    fill={r.key === 'platform' ? `url(#${hatchId})` : color}
                    stroke={color}
                    strokeWidth={1.5}
                  />
                  {over(values[r.key]) && <Arrow x={x(cap)} y={yy} />}
                </g>
              ) : (
                <g onPointerMove={(e) => show(e, ivText(r.label, values[r.key]))} onPointerLeave={() => setTip(null)}>
                  <rect x={x(0)} y={yy - 12} width={width - x(0)} height={24} fill="transparent" />
                  <RangeBand
                    className="t-cal"
                    x05={x(values[r.key].p05)}
                    x25={x(values[r.key].p25)}
                    x50={x(values[r.key].p50)}
                    x75={x(values[r.key].p75)}
                    x95={x(values[r.key].p95)}
                    y={yy}
                    h={compact ? 10 : 14}
                    color={color}
                  />
                  {over(values[r.key].p95) && <Arrow x={x(cap)} y={yy} />}
                </g>
              )}
            </g>
          );
        })}
        {/* answer key */}
        <line x1={x(values.truth)} x2={x(values.truth)} y1={top - 6} y2={h - 18} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="3 3" />
        <Diamond x={x(values.truth)} y={top - 6} size={6} />
        <rect
          x={x(values.truth) - 8}
          y={top - 14}
          width={16}
          height={h - top}
          fill="transparent"
          onPointerMove={(e) => show(e, <>Answer key: {roas(values.truth)} per $1 (simulated)</>)}
          onPointerLeave={() => setTip(null)}
        />
      </svg>
      <Tooltip tip={tip} width={width} />
      <ChartSummary>
        {channelName}. Answer key {roas(values.truth)} per dollar. Platform-reported {roas(values.platform)}. Last-click {roas(values.lastClick)}. MMM 90% range{' '}
        {roas(values.mmm.p05)} to {roas(values.mmm.p95)}. With lift test {roas(values.mmmCalibrated.p05)} to {roas(values.mmmCalibrated.p95)}.
      </ChartSummary>
    </div>
  );
}

function Arrow({ x, y }: { x: number; y: number }) {
  return <path d={`M${x - 2},${y - 5} L${x + 6},${y} L${x - 2},${y + 5}`} fill="none" stroke="var(--ink)" strokeWidth={1.5} />;
}
