import { z } from 'zod';

export const VIEWS = ['story', 'plan', 'lab', 'data', 'limits'] as const;
export type View = (typeof VIEWS)[number];

export const SCENARIOS = ['clean-room', 'brand-harvest', 'slow-burn', 'twins', 'demand-mirage'] as const;
export type ScenarioId = (typeof SCENARIOS)[number];

const clampInt = (lo: number, hi: number, fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => {
      const n = v === undefined ? NaN : Math.round(Number(v));
      return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
    });

/** URL state, v=1. Everything is validated and clamped; uploads never go in the URL. */
const schema = z.object({
  view: z.enum(VIEWS).catch('story'),
  s: z.enum(SCENARIOS).catch('brand-harvest'),
  card: clampInt(1, 4, 1),
  /** Total weekly budget as a percent of current (70-130). */
  b: clampInt(70, 130, 100),
  /** Manual per-channel shifts in percent, each clamped to ±30. Empty = use the recommendation. */
  a: z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .slice(0, 12)
            .map((x) => Math.max(-30, Math.min(30, Math.round(Number(x)) || 0)))
        : null,
    ),
  cal: z
    .string()
    .optional()
    .transform((v) => v !== '0'),
});

export type UrlState = z.output<typeof schema>;

export function readUrl(search: string = window.location.search): UrlState {
  const p = new URLSearchParams(search);
  const raw: Record<string, string> = {};
  for (const k of ['view', 's', 'card', 'b', 'a', 'cal']) {
    const v = p.get(k);
    if (v !== null) raw[k] = v;
  }
  return schema.parse(raw);
}

export function writeUrl(st: UrlState, replace = true): void {
  const p = new URLSearchParams();
  p.set('v', '1');
  if (st.view !== 'story') p.set('view', st.view);
  if (st.s !== 'brand-harvest') p.set('s', st.s);
  if (st.view === 'story' && st.card !== 1) p.set('card', String(st.card));
  if (st.b !== 100) p.set('b', String(st.b));
  if (st.a) p.set('a', st.a.join(','));
  if (!st.cal) p.set('cal', '0');
  const url = `${window.location.pathname}?${p.toString()}`;
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
}
