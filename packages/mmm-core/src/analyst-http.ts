/**
 * /api/analyst as a plain Request -> Response handler, so the same code runs
 * in the Vercel Edge function, the Vite dev server and the tests.
 *
 * GET  -> { live, reason? }  (is the live analyst available right now)
 * POST { mode: "copilot", question, scenario, calibrated } -> JSON:
 *   { source: "live", kind: "proposal", args, model } | { source: "live", kind: "none", reason }
 *   | { source: "saved", reason }   (the visitor gets the phrase hints instead)
 * POST { question, scenario, calibrated } -> text/event-stream:
 *   event: status  { stage: "thinking" }
 *   event: delta   { text }            (only validated, filled-in text)
 *   event: done    { validated, source: "live" | "decline" | "saved", model?, reason? }
 * Refusals before the stream starts are JSON with a generic { reason }.
 *
 * State (rate buckets, answer cache, circuit breaker) lives in the isolate.
 * If Upstash REST credentials are set, shared per-IP and global daily caps
 * switch on as well. When anything fails the client shows the saved memo, so
 * the worst case of a spent free quota is the saved memo, never a bill.
 */
import { z } from 'zod';
import { ANALYST_DEFAULTS, DECLINE_TEXT, askAnalyst, nimClient, screenQuestion, type AnalystOutcome, type Complete } from './analyst.ts';
import { askCopilot, type CopilotParse } from './copilot.ts';
import type { Results } from './schema.ts';

export type Env = Record<string, string | undefined>;

export interface HandlerOptions {
  results: Results;
  env: Env;
  /** Injected for tests; defaults to the NVIDIA client built from env. */
  complete?: Complete;
  fetchFn?: typeof fetch;
  now?: () => number;
}

const BODY_LIMIT = 2048;
const CACHE_TTL_MS = 6 * 3600_000;
const CACHE_MAX = 300;
const BREAKER_MS = 30 * 60_000;
const BREAKER_STATUSES = new Set([401, 403, 404, 410, 429]);

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

/** Token bucket: `rate` tokens per minute, burst `burst`. */
class Buckets {
  private m = new Map<string, { tokens: number; at: number }>();
  constructor(
    private rate: number,
    private burst: number,
  ) {}
  take(key: string, now: number): boolean {
    const b = this.m.get(key) ?? { tokens: this.burst, at: now };
    b.tokens = Math.min(this.burst, b.tokens + ((now - b.at) / 60_000) * this.rate);
    b.at = now;
    if (this.m.size > 5000) this.m.clear();
    if (b.tokens < 1) {
      this.m.set(key, b);
      return false;
    }
    b.tokens -= 1;
    this.m.set(key, b);
    return true;
  }
}

export function normalizeQuestion(q: string): string {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

function sse(events: [string, unknown][]): string {
  return events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
}

/** Splits text into small chunks so the client can show it arriving. */
export function chunkText(text: string, words = 4): string[] {
  const parts = text.split(/(?<=\s)/);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += words) out.push(parts.slice(i, i + words).join(''));
  return out;
}

export function createAnalystHandler(opts: HandlerOptions) {
  const env = opts.env;
  const now = opts.now ?? Date.now;
  const ids = opts.results.scenarios.map((s) => s.id) as [string, ...string[]];
  const askSchema = z.object({
    question: z.string().trim().min(3).max(ANALYST_DEFAULTS.maxQuestionChars),
    scenario: z.enum(ids),
    calibrated: z.boolean(),
    mode: z.enum(['ask', 'copilot']).default('ask'),
  });

  const enabled = (env.ANALYST_ENABLED ?? 'true').toLowerCase() !== 'false';
  const apiKey = env.NVIDIA_API_KEY;
  const models = [env.NVIDIA_MODEL || ANALYST_DEFAULTS.primary, env.NVIDIA_FALLBACK_MODEL || ANALYST_DEFAULTS.fallback];
  const complete = opts.complete ?? (apiKey ? nimClient(apiKey, env.NVIDIA_BASE_URL || ANALYST_DEFAULTS.baseUrl, opts.fetchFn) : undefined);
  const allowedOrigins = new Set((env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const salt = env.IP_HASH_SALT || crypto.randomUUID();
  const upstash = {
    url: env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN,
  };
  const perIp = new Buckets(num(env.ANALYST_IP_PER_MIN, 4), num(env.ANALYST_IP_BURST, 4));
  const globalBucket = new Buckets(num(env.ANALYST_GLOBAL_PER_MIN, 30), num(env.ANALYST_GLOBAL_PER_MIN, 30));
  const ipDaily = num(env.ANALYST_IP_DAILY, 25);
  const globalDaily = num(env.ANALYST_GLOBAL_DAILY, 800);

  const cache = new Map<string, { at: number; outcome: AnalystOutcome }>();
  const copilotCache = new Map<string, { at: number; parse: CopilotParse; model?: string }>();
  const breaker = new Map<string, number>(); // model -> open until

  const openModels = () => models.filter((m) => (breaker.get(m) ?? 0) <= now());

  function status(): { live: boolean; reason?: string } {
    if (!enabled) return { live: false, reason: 'off' };
    if (!complete) return { live: false, reason: 'no_key' };
    if (!openModels().length) return { live: false, reason: 'paused' };
    return { live: true };
  }

  /** Shared daily caps through Upstash REST; fails open to the isolate limits. */
  async function sharedCapsOk(ipHash: string): Promise<boolean> {
    if (!upstash.url || !upstash.token) return true;
    const day = new Date(now()).toISOString().slice(0, 10);
    const cmds: string[][] = [
      ['INCR', `oc:all:${day}`],
      ['EXPIRE', `oc:all:${day}`, '90000'],
    ];
    // per-IP keys only with a configured salt, so hashes are stable across isolates
    if (env.IP_HASH_SALT) cmds.push(['INCR', `oc:ip:${ipHash}:${day}`], ['EXPIRE', `oc:ip:${ipHash}:${day}`, '90000']);
    try {
      const res = await (opts.fetchFn ?? fetch)(`${upstash.url.replace(/\/$/, '')}/pipeline`, {
        method: 'POST',
        headers: { authorization: `Bearer ${upstash.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(cmds),
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) return true;
      const out = (await res.json()) as { result?: number }[];
      if ((out[0]?.result ?? 0) > globalDaily) return false;
      if (env.IP_HASH_SALT && (out[2]?.result ?? 0) > ipDaily) return false;
      return true;
    } catch {
      return true;
    }
  }

  function originOk(req: Request): boolean {
    const origin = req.headers.get('origin');
    const site = req.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') {
      if (!origin || !allowedOrigins.has(origin)) return false;
    }
    if (!origin) return true;
    return origin === new URL(req.url).origin || allowedOrigins.has(origin);
  }

  function stream(outcomeP: Promise<AnalystOutcome>): Response {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        ctrl.enqueue(enc.encode(sse([['status', { stage: 'thinking' }]])));
        let outcome: AnalystOutcome;
        try {
          outcome = await outcomeP;
        } catch {
          outcome = { kind: 'unavailable', reason: 'upstream', attempts: [] };
        }
        if (outcome.kind === 'answer') {
          ctrl.enqueue(enc.encode(sse(chunkText(outcome.text).map((t) => ['delta', { text: t }] as [string, unknown]))));
          ctrl.enqueue(enc.encode(sse([['done', { validated: true, source: 'live', model: outcome.model }]])));
        } else if (outcome.kind === 'decline') {
          ctrl.enqueue(enc.encode(sse([['delta', { text: DECLINE_TEXT }], ['done', { validated: true, source: 'decline' }]])));
        } else {
          ctrl.enqueue(enc.encode(sse([['done', { validated: false, source: 'saved', reason: outcome.reason }]])));
        }
        ctrl.close();
      },
    });
    return new Response(body, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      },
    });
  }

  return async function handle(req: Request): Promise<Response> {
    if (req.method === 'GET') return json(200, status());
    if (req.method !== 'POST') return json(405, { reason: 'method' }, { allow: 'GET, POST' });
    if (!originOk(req)) return json(403, { reason: 'origin' });
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return json(415, { reason: 'type' });
    const text = await req.text();
    if (text.length > BODY_LIMIT) return json(413, { reason: 'size' });
    let parsed: z.infer<typeof askSchema>;
    try {
      parsed = askSchema.parse(JSON.parse(text));
    } catch {
      return json(400, { reason: 'request' });
    }

    const st = status();
    if (!st.live) return json(503, { reason: st.reason });

    const cacheKey = `${parsed.scenario}|${parsed.calibrated ? 1 : 0}|${normalizeQuestion(parsed.question)}`;
    const copilotReply = (p: CopilotParse, model?: string) =>
      p.kind === 'proposal'
        ? json(200, { source: 'live', kind: 'proposal', args: p.args, model })
        : p.kind === 'none'
          ? json(200, { source: 'live', kind: 'none', reason: p.reason })
          : json(200, { source: 'saved', reason: 'invalid' });
    if (parsed.mode === 'copilot') {
      if (screenQuestion(parsed.question) === 'decline') return copilotReply({ kind: 'none', reason: 'not a budget change' });
      const chit = copilotCache.get(cacheKey);
      if (chit && now() - chit.at < CACHE_TTL_MS) return copilotReply(chit.parse, chit.model);
    } else {
      const hit = cache.get(cacheKey);
      if (hit && now() - hit.at < CACHE_TTL_MS) return stream(Promise.resolve(hit.outcome));
    }

    const ip = req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const ipHash = await sha256(`${salt}:${ip}`);
    if (!perIp.take(ipHash, now()) || !globalBucket.take('all', now())) return json(429, { reason: 'busy' }, { 'retry-after': '60' });
    if (!(await sharedCapsOk(ipHash))) return json(429, { reason: 'quota' }, { 'retry-after': '3600' });

    const result = opts.results.scenarios.find((s) => s.id === parsed.scenario)!;
    if (parsed.mode === 'copilot') {
      const r = await askCopilot({ text: parsed.question, channels: result.channels, complete: complete!, models: openModels() });
      for (const a of r.attempts) if (a.status && BREAKER_STATUSES.has(a.status)) breaker.set(a.model, now() + BREAKER_MS);
      if (r.parse.kind === 'invalid') {
        const reason = r.attempts.some((a) => a.invalid) ? 'invalid' : r.attempts.some((a) => a.status) ? 'upstream' : 'timeout';
        return json(200, { source: 'saved', reason });
      }
      if (copilotCache.size >= CACHE_MAX) copilotCache.delete(copilotCache.keys().next().value!);
      copilotCache.set(cacheKey, { at: now(), parse: r.parse, model: r.model });
      return copilotReply(r.parse, r.model);
    }
    const outcomeP = askAnalyst({ question: parsed.question, result, calibrated: parsed.calibrated, complete: complete!, models: openModels(), now }).then(
      (outcome) => {
        for (const a of outcome.attempts) if (a.status && BREAKER_STATUSES.has(a.status)) breaker.set(a.model, now() + BREAKER_MS);
        if (outcome.kind !== 'unavailable') {
          if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
          cache.set(cacheKey, { at: now(), outcome });
        }
        return outcome;
      },
    );
    return stream(outcomeP);
  };
}
