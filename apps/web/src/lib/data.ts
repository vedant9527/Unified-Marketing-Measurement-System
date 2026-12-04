import { useEffect, useState } from 'react';
import { resultsSchema, type Results } from '@overclaim/mmm-core/schema';

let resultsPromise: Promise<Results> | null = null;

/** Full results (all scenarios). The story itself renders from the bundled story.json first. */
export function loadResults(): Promise<Results> {
  resultsPromise ??= fetch('/data/results.json')
    .then((r) => {
      if (!r.ok) throw new Error(`results.json ${r.status}`);
      return r.json();
    })
    .then((j) => resultsSchema.parse(j));
  return resultsPromise;
}

export function useResults(): { data: Results | null; error: string | null } {
  const [data, setData] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadResults()
      .then((d) => live && setData(d))
      .catch((e: unknown) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, []);
  return { data, error };
}

export interface Coverage {
  seeds: number;
  draws: number;
  scenarios: Record<
    string,
    {
      uncalibrated: { contribution: number; roas: number; mroas: number };
      calibrated: { contribution: number; roas: number; mroas: number };
      move: { trueGainShare: number; medianModelPct: number; medianTruePct: number; medianBestPct: number; capturedShare: number };
      roasByChannel: { channels: string[]; uncalibrated: number[]; calibrated: number[] };
      digitalTotalCovered: number;
      searchUncalibratedExcludes: number;
      testBeatsCost: Record<string, number>;
      storySeed: number;
    }
  >;
}

export function useCoverage(): Coverage | null {
  const [c, setC] = useState<Coverage | null>(null);
  useEffect(() => {
    fetch('/data/coverage.json')
      .then((r) => r.json())
      .then(setC)
      .catch(() => setC(null));
  }, []);
  return c;
}

export interface ScenarioMemo {
  summary: string;
  chips: { question: string; answer: string }[];
}

export interface MemoFile {
  generatedWith: string;
  story: Record<string, string>;
  scenarios: Record<string, { calibrated: ScenarioMemo; uncalibrated: ScenarioMemo }>;
}

export function useMemoData(): MemoFile | null {
  const [m, setM] = useState<MemoFile | null>(null);
  useEffect(() => {
    fetch('/data/memo.json')
      .then((r) => (r.ok ? r.json() : null))
      .then(setM)
      .catch(() => setM(null));
  }, []);
  return m;
}
