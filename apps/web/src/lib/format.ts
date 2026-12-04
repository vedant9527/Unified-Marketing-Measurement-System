import { formatFact } from '@overclaim/mmm-core/payload';

export const usd = (v: number) => formatFact({ value: v, unit: 'usd' });
export const pct = (v: number) => formatFact({ value: v, unit: 'pct' });
export const share = (v: number) => formatFact({ value: v, unit: 'share' });
export const ratio = (v: number) => formatFact({ value: v, unit: 'ratio' });
/** ROAS as "$1.58 per $1". */
export const roas = (v: number) => `$${v.toFixed(2)}`;
