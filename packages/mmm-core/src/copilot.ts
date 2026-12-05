/**
 * The Copilot's one tool, simulate_reallocation, and everything around it:
 * the argument schema, a deterministic phrase parser (so the Copilot works
 * with no API key), the model prompt and reply parser, and the resolver that
 * turns arguments into per-channel shifts. Nothing here changes a plan; the
 * visitor applies a proposal.
 *
 * Shifts are percent changes from today's weekly spend, capped at ±30 per
 * channel, matching the Plan tab and the URL's `a` parameter.
 */
import { z } from 'zod';
import { UpstreamError, type ChatMessage, type Complete } from './analyst.ts';
import { MAX_SHIFT as OPT_MAX_SHIFT } from './optimize.ts';
import { unknownChannels } from './validator.ts';

/** Per-channel cap in percent, the same ±30% the optimizer uses. */
const MAX_SHIFT = Math.round(OPT_MAX_SHIFT * 100);
export const BUDGET_MIN = 70;
export const BUDGET_MAX = 130;

export interface CopilotChannel {
  id: string;
  name: string;
}

export const changeSchema = z.object({
  channel: z.string(),
  /** Signed: negative cuts, positive adds. */
  change: z.number().finite(),
  unit: z.enum(['pct', 'usd']),
});

export const reallocationSchema = z.object({
  changes: z.array(changeSchema).max(12),
  /** Channel that absorbs the difference so the total holds. */
  rebalance_to: z.string().nullable(),
  /** Total weekly budget as a percent of today's; null = let it follow the changes (or hold it, with rebalance_to). */
  total_pct: z.number().finite().nullable(),
});

export type Reallocation = z.infer<typeof reallocationSchema>;

/** Checks channel ids against the scenario. Returns null when anything is off. */
export function checkReallocation(raw: unknown, channels: CopilotChannel[]): Reallocation | null {
  const r = reallocationSchema.safeParse(raw);
  if (!r.success) return null;
  const ids = new Set(channels.map((c) => c.id));
  if (r.data.changes.some((c) => !ids.has(c.channel))) return null;
  if (r.data.rebalance_to !== null && !ids.has(r.data.rebalance_to)) return null;
  // the channel that absorbs the difference cannot also be one that is changed
  if (r.data.rebalance_to !== null && r.data.changes.some((c) => c.channel === r.data.rebalance_to)) return null;
  if (!r.data.changes.length && r.data.total_pct === null) return null;
  return r.data;
}

export interface ResolvedProposal {
  /** Integer percent shift from today per channel. */
  shifts: number[];
  /** Integer total budget percent of today (70-130). */
  budgetPct: number;
  /** Plain-language notes about caps and how the total was handled. */
  notes: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The plan a proposal starts from: integer shifts from today and the total budget percent. */
export interface ProposalBase {
  shifts: number[];
  budgetPct: number;
}

/**
 * Turns tool arguments into shifts the Plan tab can apply. A proposal starts
 * from `base` (the plan on screen; today's spend if omitted) and changes only
 * what the request mentions. Percent changes are points of today's spend, so
 * "cut TV by 10%" takes TV from +30% to +20%; dollar changes are absolute.
 */
export function resolveReallocation(args: Reallocation, x0: number[], channels: CopilotChannel[], base?: ProposalBase): ResolvedProposal {
  const idx = new Map(channels.map((c, i) => [c.id, i]));
  const name = (i: number) => channels[i].name;
  const W0 = x0.reduce((a, b) => a + b, 0);
  const baseBudget = base?.budgetPct ?? 100;
  const notes: string[] = [];
  const shift = base ? base.shifts.slice(0, x0.length).map((v) => v ?? 0) : x0.map(() => 0);
  const touched = new Set<number>();

  for (const ch of args.changes) {
    const i = idx.get(ch.channel)!;
    const pct = ch.unit === 'pct' ? ch.change : x0[i] > 0 ? (ch.change / x0[i]) * 100 : 0;
    shift[i] += pct;
    touched.add(i);
  }
  for (const i of touched) {
    if (Math.abs(shift[i]) > MAX_SHIFT) {
      notes.push(`${name(i)} is capped at ${shift[i] > 0 ? '+' : '−'}${MAX_SHIFT}% of today.`);
      shift[i] = clamp(shift[i], -MAX_SHIFT, MAX_SHIFT);
    }
  }

  const spendOf = (s: number[]) => s.reduce((a, v, i) => a + x0[i] * (1 + v / 100), 0);
  let budgetPct: number;

  if (args.rebalance_to !== null) {
    const r = idx.get(args.rebalance_to)!;
    const target = (W0 * (args.total_pct ?? baseBudget)) / 100;
    const others = spendOf(shift.map((v, i) => (i === r ? -100 : v)));
    const need = x0[r] > 0 ? ((target - others) / x0[r] - 1) * 100 : 0;
    shift[r] = clamp(need, -MAX_SHIFT, MAX_SHIFT);
    if (Math.abs(need - shift[r]) > 0.5) notes.push(`${name(r)} can only go to ${shift[r] > 0 ? '+' : '−'}${MAX_SHIFT}% of today, so the total moves with the difference.`);
    budgetPct = (spendOf(shift) / W0) * 100;
  } else if (args.total_pct !== null) {
    // spread the gap over channels the request did not mention, in proportion to today's spend
    const target = (W0 * args.total_pct) / 100;
    const free = x0.map((_, i) => i).filter((i) => !touched.has(i));
    const freeSpend = free.reduce((a, i) => a + x0[i], 0);
    const gap = target - spendOf(shift);
    if (free.length && freeSpend > 0 && Math.abs(gap) > 1e-9) {
      const each = (gap / freeSpend) * 100;
      let capped = false;
      for (const i of free) {
        const want = shift[i] + each;
        shift[i] = clamp(want, -MAX_SHIFT, MAX_SHIFT);
        if (Math.abs(want - shift[i]) > 0.5) capped = true;
      }
      if (capped) notes.push('Some of the other channels hit their ±30% caps, so the total misses the target.');
      else if (Math.abs(each) >= 0.5) notes.push(`The other channels each move ${each > 0 ? '+' : '−'}${Math.abs(Math.round(each))} points to hit the total.`);
    }
    budgetPct = (spendOf(shift) / W0) * 100;
  } else {
    budgetPct = (spendOf(shift) / W0) * 100;
    if (Math.round(budgetPct) !== Math.round(baseBudget)) notes.push(`Nothing absorbs the change, so the total budget moves to ${Math.round(budgetPct)}% of today.`);
  }

  if (budgetPct < BUDGET_MIN || budgetPct > BUDGET_MAX) {
    notes.push(`The total is held to the Plan tab's ${BUDGET_MIN}–${BUDGET_MAX}% range.`);
    budgetPct = clamp(budgetPct, BUDGET_MIN, BUDGET_MAX);
  }
  return { shifts: shift.map((v) => Math.round(v) + 0), budgetPct: Math.round(budgetPct), notes };
}

// ---------------------------------------------------------------------------
// Deterministic phrase parser for the common forms. Returns null for anything
// it does not fully understand, so the model (or a hint) takes over.

function channelMatcher(channels: CopilotChannel[]) {
  const alias = new Map<string, string>();
  for (const c of channels) {
    alias.set(c.id.toLowerCase(), c.id);
    alias.set(c.name.toLowerCase(), c.id);
  }
  if (alias.has('tv')) alias.set('television', alias.get('tv')!);
  if (alias.has('search')) alias.set('paid search', alias.get('search')!);
  if (alias.has('social')) alias.set('paid social', alias.get('social')!);
  const names = [...alias.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return { re: `(${names.join('|')})`, get: (s: string) => alias.get(s.toLowerCase().trim()) };
}

function amount(s: string): { change: number; unit: 'pct' | 'usd' } | null {
  const m = /^\$?\s*(\d+(?:\.\d+)?)\s*(k|thousand)?\s*(%|percent|pct)?$/i.exec(s.trim());
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? 1000 : 1);
  if (m[3]) return { change: n, unit: 'pct' };
  if (s.trim().startsWith('$') || m[2]) return { change: n, unit: 'usd' };
  return null;
}

export function parsePhrase(text: string, channels: CopilotChannel[]): Reallocation | null {
  const ch = channelMatcher(channels);
  const AMT = String.raw`(\$?\s*\d+(?:\.\d+)?\s*(?:k|thousand)?\s*(?:%|percent|pct)?)`;
  const SPEND = String.raw`(?:\s+(?:spend|spending|budget))?`;
  const CUT = '(?:cut|reduce|lower|decrease|trim|drop|pull back)';
  const ADD = '(?:raise|increase|boost|grow|lift)';
  const out: Reallocation = { changes: [], rebalance_to: null, total_pct: null };

  const clauses = text
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .split(/\s*(?:,|;|\band then\b|\bthen\b|\band\b)\s*/)
    .map((c) => c.replace(/^(please|can you|could you|let's|lets|i want to|try to|try)\s+/, '').replace(/\s+(please|instead)$/, '').trim())
    .filter(Boolean);
  if (!clauses.length) return null;

  const rules: [RegExp, (m: RegExpExecArray) => boolean][] = [
    // move 10% (of the budget) from tv to search
    [
      new RegExp(String.raw`^(?:move|shift|reallocate|transfer)\s+${AMT}\s+(?:of\s+(?:the\s+)?(?:budget|spend)\s+)?from\s+(?:the\s+)?${ch.re}${SPEND}\s+(?:to|into|toward|towards)\s+(?:the\s+)?${ch.re}${SPEND}$`),
      (m) => {
        const a = amount(m[1]);
        const from = ch.get(m[2]);
        const to = ch.get(m[3]);
        if (!a || !from || !to || from === to) return false;
        out.changes.push({ channel: from, change: -a.change, unit: a.unit });
        out.rebalance_to = to;
        return true;
      },
    ],
    // cut tv by 20%
    [
      new RegExp(String.raw`^${CUT}\s+(?:the\s+)?${ch.re}${SPEND}\s+by\s+${AMT}$`),
      (m) => {
        const a = amount(m[2]);
        const c = ch.get(m[1]);
        if (!a || !c) return false;
        out.changes.push({ channel: c, change: -a.change, unit: a.unit });
        return true;
      },
    ],
    // raise search by 10%
    [
      new RegExp(String.raw`^${ADD}\s+(?:the\s+)?${ch.re}${SPEND}\s+by\s+${AMT}$`),
      (m) => {
        const a = amount(m[2]);
        const c = ch.get(m[1]);
        if (!a || !c) return false;
        out.changes.push({ channel: c, change: a.change, unit: a.unit });
        return true;
      },
    ],
    // add 15% to search / take 10% from radio
    [
      new RegExp(String.raw`^(add|put|take|remove)\s+${AMT}\s+(?:to|into|from|off)\s+(?:the\s+)?${ch.re}${SPEND}$`),
      (m) => {
        const a = amount(m[2]);
        const c = ch.get(m[3]);
        if (!a || !c) return false;
        const sign = m[1] === 'take' || m[1] === 'remove' ? -1 : 1;
        out.changes.push({ channel: c, change: sign * a.change, unit: a.unit });
        return true;
      },
    ],
    // put it (all) into search / give the difference to search / let search absorb it
    [
      new RegExp(String.raw`^(?:put|move|give|send|shift)\s+(?:it|that|the (?:difference|savings|rest|money))(?:\s+all)?\s+(?:to|into|toward|towards)\s+(?:the\s+)?${ch.re}${SPEND}$`),
      (m) => {
        const c = ch.get(m[1]);
        if (!c) return false;
        out.rebalance_to = c;
        return true;
      },
    ],
    // keep the total the same
    [
      /^(?:keep|hold)\s+(?:the\s+)?(?:total|budget|total budget|overall budget)(?:\s+spend)?\s+(?:the same|flat|fixed|constant|steady|unchanged)$/,
      () => {
        out.total_pct = 100;
        return true;
      },
    ],
    // set the total budget to 110%
    [
      new RegExp(String.raw`^(?:set|make|change|put)\s+(?:the\s+)?(?:total|budget|total budget|overall budget)\s+(?:to|at)\s+${AMT}(?:\s+of today)?$`),
      (m) => {
        const a = amount(m[1]);
        if (!a || a.unit !== 'pct') return false;
        out.total_pct = a.change;
        return true;
      },
    ],
  ];

  for (const clause of clauses) {
    let ok = false;
    for (const [re, apply] of rules) {
      const m = re.exec(clause);
      if (m) {
        ok = apply(m);
        break;
      }
    }
    if (!ok) return null;
  }
  if (out.rebalance_to && out.changes.some((c) => c.channel === out.rebalance_to)) return null;
  return checkReallocation(out, channels);
}

// ---------------------------------------------------------------------------
// Model prompt and reply parsing

export function copilotPrompt(channels: CopilotChannel[]): string {
  const list = channels.map((c) => `${c.id} (${c.name})`).join(', ');
  return [
    'You turn a budget request into arguments for one tool, simulate_reallocation. You never apply anything; the visitor reviews and applies the proposal.',
    'Reply with one JSON object and nothing else, in one of these two shapes:',
    '{"tool":"simulate_reallocation","arguments":{"changes":[{"channel":"<id>","change":<signed number>,"unit":"pct"|"usd"}],"rebalance_to":"<id>"|null,"total_pct":<number>|null}}',
    '{"tool":"none","reason":"<short reason>"}',
    '',
    `Channel ids: ${list}. Use only these ids. Any other channel or platform means tool "none".`,
    'Rules:',
    '- change is the signed change to that channel\'s weekly spend: negative to cut, positive to add. unit "pct" is percent of that channel\'s own spend; unit "usd" is dollars a week ($5K means 5000).',
    '- "Move X from A to B" means A gets a negative change of X and rebalance_to is B. Do not also list B in changes.',
    '- rebalance_to is the channel that absorbs the difference so the total holds. Set it only when the request names that channel ("to B", "into B", "let B take it"). "Raise display" or "cut TV" alone names none: rebalance_to is null.',
    '- total_pct is the total weekly budget as a percent of today (for example "keep the total the same" is 100, "grow the budget by ten percent" is 110). Otherwise null.',
    '- When the request changes only the total and says which channel gets the extra (or loses the cut), changes is empty and that channel is rebalance_to.',
    '- Questions, explanations, requests about real companies, or anything that is not a budget change: tool "none".',
    '',
    'Examples:',
    '"shift a quarter of print into display" -> {"tool":"simulate_reallocation","arguments":{"changes":[{"channel":"print","change":-25,"unit":"pct"}],"rebalance_to":"display","total_pct":null}}',
    '"spend $3k less on radio each week" -> {"tool":"simulate_reallocation","arguments":{"changes":[{"channel":"radio","change":-3000,"unit":"usd"}],"rebalance_to":null,"total_pct":null}}',
    '"add a fifth more to social" -> {"tool":"simulate_reallocation","arguments":{"changes":[{"channel":"social","change":20,"unit":"pct"}],"rebalance_to":null,"total_pct":null}}',
    '"cut the total budget to 90% and take it all out of print" -> {"tool":"simulate_reallocation","arguments":{"changes":[],"rebalance_to":"print","total_pct":90}}',
    '"move money from snapchat to tv" -> {"tool":"none","reason":"this brand has no Snapchat channel"}',
    '"why is tv so expensive?" -> {"tool":"none","reason":"a question, not a budget change"}',
  ].join('\n');
}

export type CopilotParse = { kind: 'proposal'; args: Reallocation } | { kind: 'none'; reason: string } | { kind: 'invalid' };

/** Parses and checks a model reply; reasoning blocks and code fences are ignored. */
export function parseCopilotReply(raw: string, channels: CopilotChannel[]): CopilotParse {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return { kind: 'invalid' };
  let j: unknown;
  try {
    j = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { kind: 'invalid' };
  }
  const o = j as { tool?: string; arguments?: unknown; reason?: unknown };
  if (o.tool === 'none') return { kind: 'none', reason: typeof o.reason === 'string' ? o.reason.slice(0, 120) : 'not a budget change' };
  if (o.tool !== 'simulate_reallocation') return { kind: 'invalid' };
  const args = checkReallocation(o.arguments, channels);
  return args ? { kind: 'proposal', args } : { kind: 'invalid' };
}

export interface CopilotAttempt {
  model: string;
  ok: boolean;
  status?: number;
  timedOut?: boolean;
  invalid?: boolean;
  /** Raw reply, shortened; for evals and debugging only, never sent to the browser. */
  reply?: string;
}

const PLATFORM_NAMES: Record<string, string> = { tiktok: 'TikTok', youtube: 'YouTube', linkedin: 'LinkedIn', ctv: 'CTV', ooh: 'OOH', sms: 'SMS', tv: 'TV' };
const platformName = (w: string) => PLATFORM_NAMES[w] ?? w[0].toUpperCase() + w.slice(1);

/** Primary model at temperature 0, then the fallback; an unparseable reply counts as a miss. */
export async function askCopilot(o: {
  text: string;
  channels: CopilotChannel[];
  complete: Complete;
  models: string[];
  attemptTimeoutMs?: number;
  /** Keep each raw reply on its attempt (evals only). */
  keepReplies?: boolean;
}): Promise<{ parse: CopilotParse; model?: string; attempts: CopilotAttempt[] }> {
  const attempts: CopilotAttempt[] = [];
  const messages: ChatMessage[] = [
    { role: 'system', content: copilotPrompt(o.channels) },
    { role: 'user', content: o.text.slice(0, 300) },
  ];
  const unknown = unknownChannels(o.text, o.channels.flatMap((c) => [c.id, c.name]));
  if (unknown.length) return { parse: { kind: 'none', reason: `this brand has no ${platformName(unknown[0])} channel` }, attempts };
  for (const model of o.models) {
    const a: CopilotAttempt = { model, ok: false };
    attempts.push(a);
    try {
      const raw = await o.complete({ model, messages, temperature: 0, maxTokens: 300, signal: AbortSignal.timeout(o.attemptTimeoutMs ?? 8000) });
      if (o.keepReplies) a.reply = raw.slice(0, 600);
      const parse = parseCopilotReply(raw, o.channels);
      if (parse.kind !== 'invalid') {
        a.ok = true;
        return { parse, model, attempts };
      }
      a.invalid = true;
    } catch (e) {
      if (e instanceof UpstreamError) a.status = e.status;
      else a.timedOut = true;
    }
  }
  return { parse: { kind: 'invalid' }, attempts };
}
