import { useEffect, useMemo, useRef, useState } from 'react';
import { useIsMobile } from '../hooks/useIsMobile';
import type { Vehicle } from '../types/api';
import { getLineColor } from './lineColors';
import { useI18n } from '../i18n-core';

interface LineFilterProps {
  vehicles: Vehicle[];
  activeLines: Set<string>;
  onToggle: (line: string) => void;
  onShowAll: () => void;
  onHideAll: () => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  legendOpen: boolean;
  onToggleLegend: () => void;
}

const compareLines = new Intl.Collator('pl', { numeric: true }).compare;

export default function LineFilter({
  vehicles,
  activeLines,
  onToggle,
  onShowAll,
  onHideAll,
  isOpen,
  onToggleOpen,
  legendOpen,
  onToggleLegend,
}: LineFilterProps) {
  const { t } = useI18n();

  const legend = [
    {
      group: t.lineFilter.tramGroup,
      items: [
        { range: '1–99', label: t.lineFilter.tram, color: '#dc2626' },
      ],
    },
    {
      group: t.lineFilter.busGroup,
      items: [
        { range: '100–199', label: t.lineFilter.cityDay, color: '#2563eb' },
        { range: '200–299', label: t.lineFilter.suburban, color: '#16a34a' },
        { range: '300–399', label: t.lineFilter.suburbanFast, color: '#9333ea' },
        { range: '400–499', label: t.lineFilter.citySupport, color: '#ea580c' },
        { range: '500–599', label: t.lineFilter.cityFast, color: '#0891b2' },
        { range: '600–699', label: t.lineFilter.cityNight, color: '#4338ca' },
        { range: '700–799', label: t.lineFilter.replacement, color: '#b45309' },
        { range: '800–899', label: t.lineFilter.special, color: '#be185d' },
        { range: '900–999', label: t.lineFilter.suburbanNight, color: '#6d28d9' },
      ],
    },
  ];

  const sortedLines = useMemo(() => {
    const lines = new Set(vehicles.map(v => v.line_number));
    return [...lines].sort(compareLines);
  }, [vehicles]);
  const selectedCount = activeLines.has('__none__') ? 0 : activeLines.size;
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) onToggleOpen();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onToggleOpen();
        trigger.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [isOpen, onToggleOpen]);

  return (
    <div
      ref={container}
      className={`absolute top-4 left-4 z-[1000] flex flex-col ${legendOpen ? 'max-h-[calc(100%-5rem)]' : ''}`}
      data-line-filter-open={isOpen}
    >
      <div className="flex shrink-0 gap-2">
        <button
          ref={trigger}
          aria-expanded={isOpen}
          onClick={onToggleOpen}
          className="flex cursor-pointer items-center gap-2 rounded-xl bg-surface/90 px-4 py-2 text-sm font-medium text-ink shadow-lg backdrop-blur-sm transition hover:bg-raised/90"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M1 3h14M3 8h10M5 13h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          {t.lineFilter.filter}
          {activeLines.size > 0 && (
            <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-xs text-white">{selectedCount}</span>
          )}
        </button>

        <button
          aria-label={t.lineFilter.legend}
          aria-expanded={legendOpen}
          onClick={onToggleLegend}
          className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-surface/90 px-3 py-2 text-sm font-medium text-ink shadow-lg backdrop-blur-sm transition hover:bg-raised/90"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.5" />
            <path d="M7 6.5v4M7 4v.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span className="hidden sm:inline">{t.lineFilter.legend}</span>
        </button>
      </div>

      {isOpen && (
        <LinePicker
          lines={sortedLines}
          activeLines={activeLines}
          onToggle={onToggle}
          onShowAll={onShowAll}
          onHideAll={onHideAll}
        />
      )}

      {legendOpen && (
        <div className="mt-2 w-64 overflow-y-auto overscroll-contain rounded-xl bg-surface/95 p-4 shadow-panel backdrop-blur-sm sm:w-72">
          {legend.map((group, gi) => (
            <div key={group.group} className={gi > 0 ? 'mt-3 border-t border-overlay/5 pt-3' : ''}>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-subtle">
                {group.group}
              </p>
              <div className="space-y-2">
                {group.items.map((cat) => (
                  <div key={cat.range} className="flex items-center gap-2.5">
                    <span
                      className="inline-block h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="text-[13px] leading-4 text-body">{cat.label}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type LinePickerProps = Pick<LineFilterProps, 'activeLines' | 'onToggle' | 'onShowAll' | 'onHideAll'> & {
  lines: string[];
};

function LinePicker({ lines, activeLines, onToggle, onShowAll, onHideAll }: LinePickerProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const prefix = query.trim().toUpperCase();
  const exact = lines.find(line => line.toUpperCase() === prefix);
  const matches = lines.filter(line => line !== exact && line.toUpperCase().startsWith(prefix));
  if (exact) matches.unshift(exact);

  function selectLine(line: string) {
    onToggle(line);
    if (!query) return;
    if (isMobile) input.current?.blur();
    else {
      input.current?.focus();
      input.current?.select();
    }
  }

  return (
    <div className="mt-2 flex min-h-0 w-72 flex-col overflow-y-auto rounded-xl bg-surface p-3 shadow-panel ring-1 ring-overlay/5 sm:w-80">
      <div className="line-search relative shrink-0">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="pointer-events-none absolute top-3 left-3 size-4 text-subtle">
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 5 5" />
        </svg>
        <input
          ref={input}
          type="text"
          role="searchbox"
          aria-label={t.lineFilter.search}
          placeholder={t.lineFilter.search + '…'}
          inputMode={lines.every(line => /^\d+$/.test(line)) ? 'numeric' : 'text'}
          enterKeyHint="go"
          autoComplete="off"
          value={query}
          onFocus={event => {
            if (isMobile && query) event.currentTarget.select();
          }}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && exact) {
              event.preventDefault();
              onToggle(exact);
              setQuery('');
              if (isMobile) event.currentTarget.blur();
            }
          }}
          className="h-10 w-full rounded-lg border border-overlay/10 bg-table pr-10 pl-9 text-base text-ink placeholder:text-subtle sm:text-sm"
        />
        {query && (
          <button
            aria-label={t.lineFilter.clearSearch}
            onClick={() => { setQuery(''); input.current?.focus(); }}
            className="absolute inset-y-0 right-0 w-10 cursor-pointer text-xl text-body"
          >
            ×
          </button>
        )}
      </div>
      <div className="my-2 grid shrink-0 grid-cols-2 gap-1.5 border-b border-overlay/10 pb-2">
        <button
          onClick={() => { setQuery(''); onShowAll(); }}
          className="cursor-pointer rounded-[4px] bg-overlay/10 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-overlay/20"
        >
          {t.lineFilter.all}
        </button>
        <button
          onClick={() => { setQuery(''); onHideAll(); }}
          className="cursor-pointer rounded-[4px] bg-overlay/10 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-overlay/20"
        >
          {t.lineFilter.clear}
        </button>
      </div>

      <div className="-mr-2 grid min-h-8 snap-y snap-mandatory grid-cols-5 gap-1.5 overflow-y-auto overscroll-contain pr-3 [scrollbar-width:thin]">
        {prefix && !matches.length && (
          <p role="status" className="col-span-full py-2 text-center text-sm text-body">{t.lineFilter.noResults}</p>
        )}
        {matches.map((line) => {
          const isActive = activeLines.size === 0 || activeLines.has(line);
          const color = getLineColor(line);
          return (
            <button
              key={line}
              onClick={() => selectLine(line)}
              aria-pressed={isActive}
              className="h-8 snap-start cursor-pointer rounded-md text-[13px] font-semibold tabular-nums transition-colors hover:inset-ring hover:inset-ring-current/50 focus-visible:-outline-offset-2"
              style={{
                backgroundColor: isActive ? color : 'transparent',
                color: isActive ? '#ffffff' : 'var(--app-body)',
                border: `2px solid ${color}`,
                opacity: isActive ? 1 : 0.65,
              }}
            >
              {line}
            </button>
          );
        })}
      </div>
    </div>
  );
}
