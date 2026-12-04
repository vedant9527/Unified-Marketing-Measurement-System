import { useCallback, useEffect, useState } from 'react';
import type { StoryResult } from '@overclaim/mmm-core/schema';
import storyFile from './data/story.json';
import { useMemoData } from './lib/data.ts';
import { readUrl, writeUrl, type UrlState, type View } from './lib/url.ts';
import { Header } from './views/Header.tsx';
import { Lab } from './views/Lab.tsx';
import { Limitations } from './views/Limitations.tsx';
import { YourData } from './views/YourData.tsx';
import { Plan } from './views/Plan.tsx';
import { Story } from './views/Story.tsx';

/** Bundled with the JS so the story paints without waiting for results.json. */
const STORY = storyFile.story as unknown as StoryResult;

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  const saved = localStorage.getItem('theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function App() {
  const [st, setSt] = useState<UrlState>(() => readUrl());
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [copied, setCopied] = useState(false);
  const memo = useMemoData();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const onPop = () => setSt(readUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /** Tab changes push history (Back works); everything else replaces it. */
  const update = useCallback((patch: Partial<UrlState>) => {
    setSt((prev) => {
      const next = { ...prev, ...patch };
      writeUrl(next, patch.view === undefined || patch.view === prev.view);
      return next;
    });
  }, []);

  const go = (view: View) => {
    update({ view });
    window.scrollTo({ top: 0 });
  };

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', next);
    setTheme(next);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt('Copy this link', window.location.href);
    }
  };

  useEffect(() => {
    const titles: Record<View, string> = {
      story: 'Overclaim · claimed vs caused',
      plan: 'Plan · Overclaim',
      lab: 'Lab · Overclaim',
      data: 'Your data · Overclaim',
      limits: 'Limitations · Overclaim',
    };
    document.title = titles[st.view];
  }, [st.view]);

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-paper">
        Skip to content
      </a>
      <Header view={st.view} onView={go} theme={theme} onTheme={toggleTheme} />
      <main id="main">
        {st.view === 'story' && (
          <Story story={STORY} card={st.card} onCard={(card) => update({ card })} onLab={() => go('lab')} onPlan={() => go('plan')} memo={memo?.story} />
        )}
        {st.view === 'plan' && (
          <Plan
            scenario={st.s}
            calibrated={st.cal}
            budgetPct={st.b}
            shifts={st.a}
            onChange={(p) => update({ ...p })}
          />
        )}
        {st.view === 'lab' && <Lab scenario={st.s} calibrated={st.cal} onChange={(p) => update({ ...p })} />}
        {st.view === 'data' && <YourData onView={go} />}
        {st.view === 'limits' && <Limitations onView={go} />}
      </main>
      <footer className="border-t border-rule">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-4 text-[12.5px] text-muted">
          <span>All brands are simulated. Ranges are bootstrap 90% intervals.</span>
          <button onClick={copyLink} className="t-ui ml-auto min-h-[36px] rounded-md border border-rule px-3 hover:border-ink hover:text-ink" aria-live="polite">
            {copied ? 'Link copied' : 'Copy link to this view'}
          </button>
        </div>
      </footer>
    </div>
  );
}
