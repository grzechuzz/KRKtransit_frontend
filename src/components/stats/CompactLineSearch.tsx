import type { FormEvent } from 'react';
import type { LineStatsSearch } from '../../hooks/useLineStatsSearch';
import { useI18n } from '../../i18n-core';
import LineStatsSearchFields from './LineStatsSearchFields';
import LineSearchButton from './LineSearchButton';

interface CompactLineSearchProps {
  title: string;
  description: string;
  search: LineStatsSearch;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  busy: boolean;
  prefix: 'hero' | 'delay';
}

export default function CompactLineSearch({ title, description, search, onSubmit, busy, prefix }: CompactLineSearchProps) {
  const { t } = useI18n();

  return (
    <>
      <header className="mb-5">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="h-8 w-1.5 shrink-0 -skew-x-12 rounded-full bg-blue-500 shadow-lg shadow-blue-500/30" />
          <h1 className="text-2xl font-bold uppercase tracking-wide text-ink sm:text-3xl">{title}</h1>
        </div>
        <p className="mt-2 text-xs text-subtle sm:text-sm">{description}</p>
        <div aria-hidden="true" className="mt-3 h-px bg-gradient-to-r from-blue-500/40 via-blue-500/10 to-transparent" />
      </header>
      <form onSubmit={onSubmit} className="mb-6 rounded-2xl border border-overlay/5 bg-gradient-to-b from-overlay/[0.04] to-transparent p-4 shadow-panel">
        <LineStatsSearchFields search={search} prefix={prefix} compact action={
          <LineSearchButton search={search} aria-busy={busy} className="min-h-11 w-full shrink-0 -skew-x-12 cursor-pointer rounded-sm bg-blue-600 px-5 py-2 text-xs font-bold uppercase tracking-widest text-white shadow-lg shadow-blue-600/20 transition-[background-color,box-shadow] hover:bg-blue-500 hover:shadow-blue-500/30 disabled:opacity-40 disabled:shadow-none sm:mr-1 sm:w-auto motion-reduce:transition-none">
            <span className="inline-block skew-x-12">{t.stats.search}</span>
          </LineSearchButton>
        } />
      </form>
    </>
  );
}
