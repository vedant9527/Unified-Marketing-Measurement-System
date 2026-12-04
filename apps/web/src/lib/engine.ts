import { useEffect, useRef, useState } from 'react';
import type { PlanReply, WorkerReply } from '../workers/engine.worker.ts';

export interface PlanRequest {
  scenario: string;
  calibrated: boolean;
  totalPct: number;
  frozen: boolean[];
  shifts: number[] | null;
}

let worker: Worker | null = null;
export function getWorker(): Worker {
  worker ??= new Worker(new URL('../workers/engine.worker.ts', import.meta.url), { type: 'module' });
  return worker;
}

let nextId = 1;

/** Runs the optimizer and simulation off the main thread; keeps only the latest answer. */
export function usePlan(req: PlanRequest | null, lane = 'main'): { result: PlanReply | null; busy: boolean; error: string | null } {
  const [result, setResult] = useState<PlanReply | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(0);
  const key = JSON.stringify(req);

  useEffect(() => {
    if (!req) {
      setResult(null);
      setBusy(false);
      return;
    }
    const w = getWorker();
    const id = nextId++;
    current.current = id;
    setBusy(true);
    const onMsg = (e: MessageEvent<WorkerReply>) => {
      if (e.data.id !== current.current) return;
      if (e.data.type === 'result') {
        setResult(e.data);
        setBusy(false);
        setError(null);
      } else if (e.data.type === 'error') {
        setError(e.data.message);
        setBusy(false);
      }
    };
    w.addEventListener('message', onMsg);
    const t = window.setTimeout(() => w.postMessage({ id, type: 'plan', lane, ...req }), 60);
    return () => {
      window.clearTimeout(t);
      w.removeEventListener('message', onMsg);
    };
  }, [key]);

  return { result, busy, error };
}

export type UploadState =
  | { phase: 'idle' }
  | { phase: 'running'; stage: string; done?: number; total?: number }
  | { phase: 'done'; result: import('@overclaim/mmm-core/upload').UploadResult; ms: number }
  | { phase: 'error'; message: string };

/** Fits an uploaded dataset in the worker. The data stays in this tab. */
export function fitUpload(dataset: import('@overclaim/mmm-core/types').Dataset, onState: (s: UploadState) => void): () => void {
  const w = getWorker();
  const id = nextId++;
  const onMsg = (e: MessageEvent<WorkerReply>) => {
    if (e.data.id !== id) return;
    if (e.data.type === 'progress') onState({ phase: 'running', stage: e.data.stage, done: e.data.done, total: e.data.total });
    else if (e.data.type === 'upload') {
      onState({ phase: 'done', result: e.data.result, ms: e.data.ms });
      w.removeEventListener('message', onMsg);
    } else if (e.data.type === 'error') {
      onState({ phase: 'error', message: e.data.message });
      w.removeEventListener('message', onMsg);
    }
  };
  w.addEventListener('message', onMsg);
  onState({ phase: 'running', stage: 'starting' });
  w.postMessage({ id, type: 'fitUpload', lane: 'upload', dataset });
  return () => {
    w.removeEventListener('message', onMsg);
    w.postMessage({ id: nextId++, type: 'cancel', lane: 'upload' });
  };
}
