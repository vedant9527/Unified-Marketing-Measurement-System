/// <reference lib="webworker" />
import { budgetBounds, optimize, simulate, type DrawCurves } from '@overclaim/mmm-core/optimize';
import type { Dataset } from '@overclaim/mmm-core/types';
import { analyzeUpload, type UploadResult } from '@overclaim/mmm-core/upload';

export type WorkerRequest =
  | { id: number; type: 'plan'; lane?: string; scenario: string; calibrated: boolean; totalPct: number; frozen: boolean[]; shifts: number[] | null }
  | { id: number; type: 'fitUpload'; lane?: string; dataset: Dataset }
  | { id: number; type: 'cancel'; lane?: string };

export interface PlanReply {
  id: number;
  type: 'result';
  x0: number[];
  plan: number[];
  lo: number[];
  hi: number[];
  total: number;
  move: ReturnType<typeof simulate>;
}

export interface UploadReply {
  id: number;
  type: 'upload';
  result: UploadResult;
  ms: number;
}

export type WorkerReply =
  | PlanReply
  | UploadReply
  | { id: number; type: 'error'; message: string }
  | { id: number; type: 'progress'; stage: string; done?: number; total?: number };

interface DrawsFile {
  x0: number[];
  uncalibrated: number[][][];
  calibrated: number[][][];
}

const cache = new Map<string, Promise<DrawsFile>>();
const load = (s: string) => {
  if (!cache.has(s)) cache.set(s, fetch(`/data/draws/${s}.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`draws ${r.status}`)))));
  return cache.get(s)!;
};
const toCurves = (d: number[][][]): DrawCurves[] => d.map((draw) => draw.map(([beta, theta, K, s]) => ({ beta, theta, K, s })));

/** Latest request id per lane: the Plan and a Copilot preview run side by side. */
const latest = new Map<string, number>();

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  const lane = msg.lane ?? 'main';
  latest.set(lane, msg.id);
  if (msg.type === 'cancel') return;
  if (msg.type === 'fitUpload') {
    // the visitor's file: fitted here, never sent anywhere
    try {
      const t0 = performance.now();
      const post = (r: WorkerReply) => (self as unknown as Worker).postMessage(r);
      post({ id: msg.id, type: 'progress', stage: 'fitting' });
      let last = 0;
      const result = analyzeUpload(msg.dataset, (done, total) => {
        if (done === total || done - last >= 5) {
          last = done;
          post({ id: msg.id, type: 'progress', stage: 'resampling', done, total });
        }
      });
      if (msg.id !== latest.get(lane)) return;
      post({ id: msg.id, type: 'upload', result, ms: Math.round(performance.now() - t0) });
    } catch (err) {
      (self as unknown as Worker).postMessage({ id: msg.id, type: 'error', message: String(err) } satisfies WorkerReply);
    }
    return;
  }
  try {
    (self as unknown as Worker).postMessage({ id: msg.id, type: 'progress', stage: 'loading draws' } satisfies WorkerReply);
    const file = await load(msg.scenario);
    if (msg.id !== latest.get(lane)) return;
    const curves = toCurves(msg.calibrated ? file.calibrated : file.uncalibrated);
    const x0 = file.x0;
    const W0 = x0.reduce((a, b) => a + b, 0);
    const bounds = budgetBounds(x0, (W0 * msg.totalPct) / 100, msg.frozen);
    let plan: number[];
    if (msg.shifts) {
      // the visitor's own shifts, rescaled so the total matches the budget
      const raw = x0.map((v, c) => (msg.frozen[c] ? v : v * (1 + (msg.shifts![c] ?? 0) / 100)));
      const free = raw.reduce((a, v, c) => a + (msg.frozen[c] ? 0 : v), 0);
      const target = bounds.total - x0.reduce((a, v, c) => a + (msg.frozen[c] ? v : 0), 0);
      plan = raw.map((v, c) => (msg.frozen[c] ? v : free > 0 ? (v * target) / free : v));
    } else {
      plan = optimize(curves, bounds);
    }
    const move = simulate(curves, x0, plan);
    if (msg.id !== latest.get(lane)) return;
    (self as unknown as Worker).postMessage({ id: msg.id, type: 'result', x0, plan, lo: bounds.lo, hi: bounds.hi, total: bounds.total, move } satisfies WorkerReply);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: msg.id, type: 'error', message: String(err) } satisfies WorkerReply);
  }
};
