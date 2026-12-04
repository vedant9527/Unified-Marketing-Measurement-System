import { scaleLinear } from '@visx/scale';
import { useState } from 'react';
import { ratio, usd } from '../lib/format.ts';
import { ChartSummary, channelColor, Tooltip, useWidth, type TipState } from './primitives.tsx';

export interface TestRow {
  channel: string;
  name: string;
  widthNow: number;
  widthAfter: number;
  cost: number;
  evsi: number;
}

interface Props {
  tests: TestRow[];
  /** Dollar value of each test, only when it cleared its bar across seeds. */
  showDollars: boolean;
  limit?: number;
}

/**
 * Next-experiment ranking. Each row shows how wide the channel's
 * marginal-return range is now (light) and how wide it is expected to be
 * after a 6-week, 20% geo holdout (dark). Rows are ranked by expected value
 * of the test minus the revenue it forgoes.
 */
export function TestRank({ tests, showDollars, limit = 6 }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(360);
  const [tip, setTip] = useState<TipState | null>(null);
  const rows = tests.slice(0, limit);
  const labelW = Math.min(76, width * 0.22);
  const rowH = 38;
  const h = rows.length * rowH + 24;
  const max = Math.max(...rows.map((r) => r.widthNow), 0.01) * 1.05;
  const x = scaleLinear({ domain: [0, max], range: [labelW, width - 8] });

  return (
    <div ref={ref} className="relative w-full">
      <svg width={width} height={h} role="img" aria-label="Experiments ranked by value, with each channel's range now and after a test">
        {rows.map((r, i) => {
          const y = i * rowH + rowH / 2;
          const col = channelColor(r.channel);
          return (
            <g
              key={r.channel}
              onPointerMove={(e) => {
                const b = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect();
                setTip({
                  x: e.clientX - b.left,
                  y: e.clientY - b.top,
                  content: (
                    <>
                      <strong>
                        #{i + 1} {r.name} geo test
                      </strong>
                      <br />
                      Marginal-return range: {ratio(r.widthNow)} wide now, about {ratio(r.widthAfter)} after.
                      <br />
                      Revenue forgone in held-out geos: about {usd(r.cost)}.
                      {showDollars && (
                        <>
                          <br />
                          Expected value of the better plan: {usd(r.evsi)}.
                        </>
                      )}
                    </>
                  ),
                });
              }}
              onPointerLeave={() => setTip(null)}
            >
              <rect x={0} y={y - rowH / 2} width={width} height={rowH} fill="transparent" />
              <text x={0} y={y + 4} className="fill-ink text-[12.5px]">
                {i + 1}. {r.name}
              </text>
              <rect x={x(0)} y={y - 9} width={x(r.widthNow) - x(0)} height={18} rx={4} fill={col} opacity={0.25} />
              <rect className="t-cal" x={x(0)} y={y - 9} width={Math.max(2, x(r.widthAfter) - x(0))} height={18} rx={4} fill={col} />
            </g>
          );
        })}
        <text x={labelW} y={h - 4} className="fill-muted text-[11px]">
          Range width now (light) vs after the test (solid)
        </text>
      </svg>
      <Tooltip tip={tip} width={width} />
      <ChartSummary>
        {rows.map((r, i) => `${i + 1}. ${r.name}: range ${ratio(r.widthNow)} now, ${ratio(r.widthAfter)} after a test.`).join(' ')}
      </ChartSummary>
    </div>
  );
}
