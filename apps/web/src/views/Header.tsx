import type { View } from '../lib/url.ts';
import { SITE } from '../site.ts';

const TABS: { view: View; label: string; desktopOnly?: boolean }[] = [
  { view: 'story', label: 'Story' },
  { view: 'plan', label: 'Plan' },
  { view: 'lab', label: 'Lab' },
  { view: 'data', label: 'Your data', desktopOnly: true },
  { view: 'limits', label: 'Limitations' },
];

export function Header({ view, onView, theme, onTheme }: { view: View; onView: (v: View) => void; theme: string; onTheme: () => void }) {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <div className="mr-auto">
          <button onClick={() => onView('story')} className="font-display text-[22px] font-semibold tracking-tight">
            Overclaim
          </button>
          <span className="ml-2 text-[13px] text-muted">
            <span className="hidden sm:inline">a marketing-measurement lab </span>by {SITE.author}
          </span>
        </div>
        <nav aria-label="Sections" className="flex items-center gap-1 text-[14px]">
          {TABS.map((t) => (
            <button
              key={t.view}
              onClick={() => onView(t.view)}
              aria-current={view === t.view ? 'page' : undefined}
              className={`t-ui min-h-[36px] rounded-md px-3 ${t.desktopOnly ? 'hidden md:inline-block' : ''} ${view === t.view ? 'bg-panel font-medium text-ink' : 'text-muted hover:text-ink'}`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-3 text-[13px] text-muted">
          <a className="hover:text-ink" href={SITE.github} target="_blank" rel="noreferrer">
            GitHub
          </a>
          {SITE.resume && (
            <a className="hover:text-ink" href={SITE.resume} target="_blank" rel="noreferrer">
              Résumé
            </a>
          )}
          <button onClick={onTheme} className="t-ui rounded-md px-2 py-1 hover:text-ink" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
        </div>
      </div>
      <p className="border-t border-rule bg-panel px-4 py-1.5 text-center text-[12.5px] text-muted">
        Synthetic brands with a known answer key. Check the model yourself.
      </p>
    </header>
  );
}
