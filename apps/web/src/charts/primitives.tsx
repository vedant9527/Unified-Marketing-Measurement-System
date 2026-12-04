import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

export const CHANNEL_VAR: Record<string, string> = {
  tv: 'var(--ch-tv)',
  radio: 'var(--ch-radio)',
  print: 'var(--ch-print)',
  search: 'var(--ch-search)',
  social: 'var(--ch-social)',
  display: 'var(--ch-display)',
  // uploaded channels reuse the validated palette in order; a 7th and 8th fall back to ink and rely on labels
  ch_1: 'var(--ch-tv)',
  ch_2: 'var(--ch-radio)',
  ch_3: 'var(--ch-print)',
  ch_4: 'var(--ch-search)',
  ch_5: 'var(--ch-social)',
  ch_6: 'var(--ch-display)',
};

export const channelColor = (id: string) => CHANNEL_VAR[id] ?? 'var(--ink)';

/** Width of a container, tracked with ResizeObserver. */
export function useWidth<T extends HTMLElement>(fallback = 600): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function usePrefersReducedMotion(): boolean {
  const [r, setR] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setR(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return r;
}

/** 45° hatch used for "claimed" marks: outline plus diagonal lines, never solid. */
export function HatchDef({ id, color }: { id: string; color: string }) {
  return (
    <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="6" stroke={color} strokeWidth="1.5" />
    </pattern>
  );
}

/** The answer key: a hollow ink diamond. */
export function Diamond({ x, y, size = 7, className }: { x: number; y: number; size?: number; className?: string }) {
  return (
    <path
      className={className}
      d={`M${x},${y - size} L${x + size},${y} L${x},${y + size} L${x - size},${y} Z`}
      fill="var(--paper)"
      stroke="var(--ink)"
      strokeWidth={2}
    />
  );
}

/** Horizontal nested range: 90% band (light) and 50% band (darker), median tick. */
export function RangeBand({
  x05,
  x25,
  x50,
  x75,
  x95,
  y,
  h = 14,
  color,
  className,
}: {
  x05: number;
  x25: number;
  x50: number;
  x75: number;
  x95: number;
  y: number;
  h?: number;
  color: string;
  className?: string;
}) {
  return (
    <g>
      <rect className={className} x={x05} y={y - h / 2} width={Math.max(1, x95 - x05)} height={h} rx={h / 2} fill={color} opacity={0.22} />
      <rect className={className} x={x25} y={y - h / 2} width={Math.max(1, x75 - x25)} height={h} rx={h / 2} fill={color} opacity={0.5} />
      <line className={className} x1={x50} x2={x50} y1={y - h / 2 - 3} y2={y + h / 2 + 3} stroke={color} strokeWidth={2.5} strokeLinecap="round" />
    </g>
  );
}

export interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

/** Hover tooltip positioned inside a relative container. */
export function Tooltip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null;
  const left = Math.min(Math.max(8, tip.x + 12), width - 220);
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 max-w-[210px] rounded-md border border-rule bg-paper px-3 py-2 text-xs leading-snug text-ink shadow-sm"
      style={{ left, top: Math.max(0, tip.y - 8) }}
    >
      {tip.content}
    </div>
  );
}

export function Swatch({ id, hatched = false }: { id: string; hatched?: boolean }) {
  const c = channelColor(id);
  return (
    <span
      aria-hidden
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px] align-middle"
      style={hatched ? { border: `1.5px solid ${c}`, background: `repeating-linear-gradient(45deg, ${c} 0 1.5px, transparent 1.5px 4px)` } : { background: c }}
    />
  );
}

/** Visually hidden text summary for screen readers. */
export function ChartSummary({ children }: { children: ReactNode }) {
  return <p className="sr-only">{children}</p>;
}
