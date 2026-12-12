import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../../i18n-core';
import { DELAY_MAP_SCALE, NO_MEASUREMENTS_COLOR } from './delayMapColors';
import { useMapStopColors } from '../../hooks/useMapStopColors';

export default function DelayMapLegend() {
  const { t } = useI18n();
  const stopColors = useMapStopColors();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="delay-map-legend pointer-events-none absolute top-4 left-4 z-[1000] flex max-h-[calc(100%_-_2rem)] w-72 max-w-[calc(100%_-_4.75rem)] flex-col items-start">
      <button type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(current => !current)}
        className="pointer-events-auto flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-surface/90 px-3 py-2 text-sm font-medium text-ink shadow-lg backdrop-blur-sm transition-colors hover:bg-raised/90 motion-reduce:transition-none">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="7" cy="7" r="6" />
          <path d="M7 6.5v4M7 4v.5" strokeLinecap="round" />
        </svg>
        {t.lineFilter.legend}
      </button>
      {open && (
        <div id={panelId} role="region" aria-label={t.lineFilter.legend} className="pointer-events-auto mt-2 min-h-0 w-full overflow-y-auto overscroll-contain rounded-xl bg-surface/95 px-4 py-3 text-[13px] leading-4 text-body shadow-panel backdrop-blur-sm [scrollbar-width:thin]">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-subtle">{t.delayMap.legendTitle}</p>
          <p className="text-muted">{t.delayMap.legendDescription}</p>
          <ul className="mt-2 space-y-2 border-t border-overlay/10 pt-2">
            {[...DELAY_MAP_SCALE, { key: 'missing' as const, color: NO_MEASUREMENTS_COLOR }].map(item => (
              <li key={item.key} className="flex items-center gap-2.5">
                <span aria-hidden="true" className="h-2.5 w-8 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                <span className="tabular-nums">{t.delayMap.colors[item.key]}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex items-center gap-2.5 border-t border-overlay/10 pt-2">
            <span aria-hidden="true" className="mx-2.5 h-3 w-3 shrink-0 rounded-full border-2" style={{ borderColor: stopColors.color, backgroundColor: stopColors.fillColor }} />
            {t.delayMap.stop}
          </div>
        </div>
      )}
    </div>
  );
}
