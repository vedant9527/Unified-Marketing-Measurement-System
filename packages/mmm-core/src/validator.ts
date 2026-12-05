import { formatFact, type Packet } from './payload.ts';
import { findBannedTerms } from './wording.ts';

/** Channel words the validator recognizes; any not in the packet is rejected. */
export const CHANNEL_VOCAB = [
  'tv', 'television', 'ctv', 'radio', 'print', 'search', 'social', 'display', 'video', 'youtube', 'facebook',
  'meta', 'instagram', 'tiktok', 'snapchat', 'pinterest', 'linkedin', 'twitter', 'reddit', 'email', 'newsletter',
  'podcast', 'podcasts', 'ooh', 'billboard', 'billboards', 'affiliate', 'affiliates', 'influencer', 'influencers',
  'audio', 'streaming', 'programmatic', 'sms', 'direct mail',
];

/** Channel or platform words in `text` that are not one of `names` (ids or display names). */
export function unknownChannels(text: string, names: string[]): string[] {
  const allowed = new Set(names.map((n) => n.toLowerCase()));
  return CHANNEL_VOCAB.filter((w) => !allowed.has(w) && new RegExp(`\\b${w.replace(' ', '\\s+')}\\b`, 'i').test(text));
}

const NUMBER_WORDS =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|half|halves|quarter|double|doubled|triple|tripled|twice|dozen|percent|percentage)\b/gi;

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  /** Memo with placeholders filled, when ok. */
  rendered?: string;
}

/**
 * Check an analyst memo written with {{key}} placeholders. Every number must
 * come from the packet: bare digits, number words, unknown keys, unknown
 * channels and banned wording are all rejected.
 */
export function validateMemo(text: string, packet: Packet): ValidationResult {
  const errors: string[] = [];
  if (!text.trim()) errors.push('empty memo');
  const keys = new Set<string>();
  for (const m of text.matchAll(PLACEHOLDER)) {
    keys.add(m[1]);
    if (!(m[1] in packet.facts)) errors.push(`unknown key {{${m[1]}}}`);
  }
  if (/\{\{|\}\}/.test(text.replace(PLACEHOLDER, ''))) errors.push('malformed placeholder');
  const bare = text.replace(PLACEHOLDER, ' ');
  const digit = bare.match(/\d/);
  if (digit) errors.push(`bare digit "${bare.slice(Math.max(0, digit.index! - 10), digit.index! + 10).trim()}"`);
  for (const m of bare.matchAll(NUMBER_WORDS)) errors.push(`number word "${m[0]}"`);
  for (const h of findBannedTerms(bare)) errors.push(`banned term "${h.match}" (${h.why})`);
  const allowed = new Set(packet.channels.flatMap((c) => [c.id.toLowerCase(), c.name.toLowerCase()]));
  for (const word of CHANNEL_VOCAB) {
    if (allowed.has(word)) continue;
    const re = new RegExp(`\\b${word.replace(' ', '\\s+')}\\b`, 'i');
    if (re.test(bare)) errors.push(`unknown channel "${word}"`);
  }
  if (errors.length) return { ok: false, errors };
  const rendered = text.replace(PLACEHOLDER, (_, k: string) => formatFact(packet.facts[k]));
  return { ok: true, errors, rendered };
}
