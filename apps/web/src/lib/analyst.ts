/** Client for /api/analyst. Only validated, filled-in text ever arrives as a delta. */

export type LiveStatus = { live: boolean; reason?: string };

export type AskDone =
  | { source: 'live'; validated: true; model?: string }
  | { source: 'decline'; validated: true }
  | { source: 'saved'; validated: false; reason: string };

let statusPromise: Promise<LiveStatus> | null = null;

export function getLiveStatus(): Promise<LiveStatus> {
  statusPromise ??= fetch('/api/analyst', { headers: { accept: 'application/json' } })
    .then(async (r) => {
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return { live: false, reason: 'absent' };
      return (await r.json()) as LiveStatus;
    })
    .catch(() => ({ live: false, reason: 'absent' }));
  return statusPromise;
}

export async function askLive(
  body: { question: string; scenario: string; calibrated: boolean },
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<AskDone> {
  let res: Response;
  try {
    res = await fetch('/api/analyst', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    return { source: 'saved', validated: false, reason: 'network' };
  }
  if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').includes('event-stream')) {
    let reason = `http_${res.status}`;
    try {
      reason = ((await res.json()) as { reason?: string }).reason ?? reason;
    } catch {
      /* not JSON */
    }
    return { source: 'saved', validated: false, reason };
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let done: AskDone | null = null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (value) buf += value;
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (!event || !data) continue;
      const d = JSON.parse(data) as Record<string, unknown>;
      if (event === 'delta' && typeof d.text === 'string') onDelta(d.text);
      if (event === 'done') done = d as unknown as AskDone;
    }
    if (end) break;
  }
  return done ?? { source: 'saved', validated: false, reason: 'cut' };
}

/** Plain-language reason shown when the saved memo stands in for a live answer. */
export function fallbackNote(reason: string): string {
  switch (reason) {
    case 'busy':
      return 'Too many questions in the last minute. Try again shortly.';
    case 'quota':
      return 'Today’s free quota for live questions is used up.';
    case 'off':
    case 'no_key':
    case 'absent':
      return 'Live questions are off on this copy of the site.';
    case 'paused':
      return 'The model provider is not responding, so live questions are paused for a while.';
    case 'rejected':
      return 'The model’s answer did not pass the number check, so it was not shown.';
    case 'timeout':
      return 'The model took too long to answer.';
    default:
      return 'The live answer could not be completed.';
  }
}

export type CopilotLive =
  | { source: 'live'; kind: 'proposal'; args: import('@overclaim/mmm-core/copilot').Reallocation; model?: string }
  | { source: 'live'; kind: 'none'; reason: string }
  | { source: 'saved'; reason: string };

/** Asks the model to turn a request into simulate_reallocation arguments. Nothing is applied here. */
export async function askCopilotLive(body: { question: string; scenario: string; calibrated: boolean }): Promise<CopilotLive> {
  try {
    const res = await fetch('/api/analyst', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...body, mode: 'copilot' }),
    });
    const j = (await res.json().catch(() => ({}))) as Partial<CopilotLive> & { reason?: string };
    if (!res.ok) return { source: 'saved', reason: j.reason ?? `http_${res.status}` };
    return j as CopilotLive;
  } catch {
    return { source: 'saved', reason: 'network' };
  }
}
