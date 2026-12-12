import { useState, useEffect, useId } from 'react';
import type { Vehicle } from '../types/api';
import { useI18n } from '../i18n-core';
import { ApiClientError } from '../api/client';
import type { useUpcomingStops } from '../hooks/useUpcomingStops';
import { delayMinutes, delayTone, type Tone } from '../utils/arrivalTiming';
import { getLineBadgeColor } from './lineColors';

interface VehiclePanelProps {
  vehicle: Vehicle;
  onClose: () => void;
  upcomingStops: ReturnType<typeof useUpcomingStops>;
}

const TONE_CLASS: Record<Tone, string> = {
  early: 'text-violet-300 [[data-theme=light]_&]:text-violet-700',
  positive: 'text-positive',
  warning: 'text-warning',
  delayed: 'text-orange-400 [[data-theme=light]_&]:text-orange-700',
  negative: 'text-negative',
};

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return now;
}

const arrivalTimeFormatter = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function ArrivalTime({ value }: { value: string | null }) {
  if (value === null) return <span>–</span>;

  // Intl omits seconds without rounding the original timestamp.
  return <time dateTime={value}>{arrivalTimeFormatter.format(new Date(value))}</time>;
}

function signedMinutes(minutes: number) {
  return minutes > 0 ? `+${minutes}` : String(minutes);
}

function PredictedArrival({ value, scheduled }: { value: string | null; scheduled: string }) {
  const minutes = value ? delayMinutes(scheduled, value) : 0;
  return (
    <span className="relative inline-block whitespace-nowrap">
      <span className="text-[15px] font-bold text-accent-strong"><ArrivalTime value={value} /></span>
      {minutes !== 0 && (
        <sup className={`absolute top-0 left-full ml-0.5 text-[11px] leading-tight font-semibold ${TONE_CLASS[delayTone(minutes)]}`}>
          {signedMinutes(minutes)}<span className="sr-only"> min</span>
        </sup>
      )}
    </span>
  );
}

function UpcomingStops({ query, defaultExpanded = true, compactCollapsed = false, expanded: controlledExpanded, onExpandedChange }: {
  query: VehiclePanelProps['upcomingStops'];
  defaultExpanded?: boolean;
  compactCollapsed?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const { t } = useI18n();
  const labels = t.vehiclePanel;
  const { data, error, isPending } = query;
  const predictionSource = data?.stops.find((stop) => stop.prediction_source != null)?.prediction_source;
  const predictionSourceLabel = predictionSource === 'ML'
    ? labels.predictionMLSource
    : predictionSource === 'OPERATOR'
      ? labels.predictionOperatorSource
      : null;
  const [localExpanded, setLocalExpanded] = useState(defaultExpanded);
  const expanded = controlledExpanded ?? localExpanded;
  const toggleExpanded = () => {
    if (onExpandedChange) onExpandedChange(!expanded);
    else setLocalExpanded(!expanded);
  };
  const contentId = useId();
  const showCompactButton = compactCollapsed && !expanded;

  let message: string | null = null;
  if (error) {
    message = error instanceof ApiClientError && error.status === 404
      ? labels.noData
      : labels.stopsError;
  } else if (isPending) {
    message = labels.loadingStops;
  } else if (!data?.stops.length) {
    message = data?.status === 'FINISHED'
      ? labels.tripFinished
      : data?.status === 'UNKNOWN'
        ? labels.progressUnknown
        : labels.noUpcomingStops;
  }

  return (
    <section className={showCompactButton ? 'mt-2' : `mt-3 border-t border-overlay/10 ${expanded ? '' : 'sm:-mb-3'}`}>
      <h2>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={toggleExpanded}
          className={`flex min-h-11 w-full touch-manipulation cursor-pointer items-center gap-2 py-2 text-left text-sm transition-colors focus-visible:-outline-offset-2! ${showCompactButton ? 'rounded-xl border border-overlay/5 bg-canvas/25 px-3 font-medium text-strong hover:border-overlay/15 active:border-overlay/20 [[data-theme=light]_&]:bg-[#f8fafc]' : 'rounded-lg px-1 font-semibold text-ink hover:text-ink'}`}
        >
          <span className="min-w-0 flex-1">{labels.upcomingStops}</span>
          {!showCompactButton && (
            <span className="shrink-0 text-xs font-normal text-accent-strong">
              {expanded ? labels.collapseStops : labels.expandStops}
            </span>
          )}
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${showCompactButton ? 'text-muted' : 'text-accent-strong'} ${expanded ? 'rotate-180' : ''}`}>
            <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </h2>
      <div id={contentId} hidden={!expanded}>
      {message ? (
        <p role="status" className="py-3 text-sm leading-relaxed text-body">{message}</p>
      ) : (
        <>
        <div
          role="region"
          aria-label={labels.upcomingStops}
          tabIndex={0}
          className="max-h-[min(10rem,25dvh)] overflow-y-auto overscroll-contain rounded-lg border border-overlay/5 bg-table [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-blue-400 sm:max-h-none"
        >
        <table aria-describedby={predictionSourceLabel ? `${contentId}-source` : undefined} className="w-full table-fixed text-sm">
          <caption className="sr-only">{labels.upcomingStops}</caption>
          <thead>
            <tr className="text-xs text-muted">
              <th scope="col" className="sticky top-0 z-10 bg-table pl-3 py-2 text-left align-middle font-medium">{labels.stop}</th>
              <th scope="col" className="sticky top-0 z-10 w-[3.75rem] bg-table py-2 text-center align-middle font-medium">{labels.scheduled}</th>
              <th scope="col" className="sticky top-0 z-10 w-[6.25rem] bg-table py-2 text-center align-middle font-medium text-accent-strong">{labels.predicted}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-overlay/5">
            {data?.stops.map((stop) => (
              <tr key={`${stop.stop_id}-${stop.sequence}`} className="h-10 align-middle leading-snug">
                <th scope="row" className="break-words pl-3 py-2 text-left font-medium text-strong">
                  {stop.stop_name}
                  {stop.stop_desc && (
                    <span className="ml-1.5 inline-block text-xs font-normal text-muted">{stop.stop_desc}</span>
                  )}
                </th>
                <td className="py-2 text-center tabular-nums text-muted">
                  <ArrivalTime value={stop.scheduled_arrival} />
                </td>
                <td className="py-2 text-center tabular-nums">
                  <PredictedArrival value={stop.predicted_arrival} scheduled={stop.scheduled_arrival} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {predictionSourceLabel && (
          <p id={`${contentId}-source`} className="mt-1.5 -mb-0.5 flex items-center justify-end gap-1.5 px-1 text-right text-[10px] leading-normal text-muted sm:mt-2.5 sm:-mb-2.5">
            <span>{labels.predictionSource}</span>
            <span
              title={predictionSource === 'ML' ? labels.predictionMLHint : undefined}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap ${predictionSource === 'ML' ? 'cursor-help text-accent' : ''}`}
            >
              {predictionSource === 'ML' && (
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" className="h-3 w-3 shrink-0">
                  <path d="m8 3 1.75 5.25L15 10l-5.25 1.75L8 17l-1.75-5.25L1 10l5.25-1.75L8 3Z" />
                  <path d="m16 1 .75 2.25L19 4l-2.25.75L16 7l-.75-2.25L13 4l2.25-.75L16 1Z" />
                </svg>
              )}
              {predictionSourceLabel}
            </span>
          </p>
        )}
        </>
      )}
      </div>
    </section>
  );
}

function LineBadge({ line, className }: { line: string; className: string }) {
  return (
    <span className={`shrink-0 rounded-lg font-bold text-white ${className}`} style={{ backgroundColor: getLineBadgeColor(line) }}>
      {line}
    </span>
  );
}

function VehicleMeta({ vehicle, upcomingStops }: Pick<VehiclePanelProps, 'vehicle' | 'upcomingStops'>) {
  const { t } = useI18n();
  const now = useNow();
  const age = Math.max(0, Math.floor((now - Date.parse(vehicle.timestamp)) / 1000));
  const stop = upcomingStops.error ? undefined : upcomingStops.data?.stops[0];
  const delay = stop?.predicted_arrival ? delayMinutes(stop.scheduled_arrival, stop.predicted_arrival) : null;

  return (
    <p className="flex flex-wrap items-baseline gap-x-1.5 text-xs leading-4 text-muted sm:text-[13px]">
      <span>
        {vehicle.license_plate} &middot; {t.vehiclePanel.updatedAgo(age)}
      </span>
      {delay !== null && (
        <span className="whitespace-nowrap">
          &middot;{' '}
          <span title={t.vehiclePanel.delayHint} className={`font-semibold tabular-nums ${TONE_CLASS[delayTone(delay)]}`}>
            <span className="sr-only">{t.vehiclePanel.delayHint}: </span>
            {delay === 0 ? t.vehiclePanel.onTime : `${signedMinutes(delay)} min`}
          </span>
        </span>
      )}
    </p>
  );
}

interface MobileVehicleBarProps extends VehiclePanelProps {
  stopsExpanded: boolean;
  onStopsExpandedChange: (expanded: boolean) => void;
}

export function MobileVehicleBar({ vehicle, onClose, upcomingStops, stopsExpanded, onStopsExpandedChange }: MobileVehicleBarProps) {
  const { t } = useI18n();

  return (
    <div className="max-h-[45dvh] shrink-0 overflow-y-auto overscroll-contain border-b border-overlay/5 bg-surface px-3 py-2 sm:hidden">
      <div className="flex items-center gap-2.5">
        <LineBadge line={vehicle.line_number} className="px-2.5 py-1 text-sm" />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words text-[15px] font-bold leading-tight text-ink">{vehicle.headsign}</p>
          <VehicleMeta vehicle={vehicle} upcomingStops={upcomingStops} />
        </div>
        <button
          onClick={onClose}
          type="button"
          className="-mr-1.5 flex h-11 w-11 shrink-0 touch-manipulation cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-overlay/5 hover:text-ink active:bg-overlay/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
          aria-label={t.vehiclePanel.close}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" className="h-5 w-5">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <UpcomingStops key={vehicle.license_plate} query={upcomingStops} defaultExpanded={false} compactCollapsed expanded={stopsExpanded} onExpandedChange={onStopsExpandedChange} />
    </div>
  );
}

export default function VehiclePanel({ vehicle, onClose, upcomingStops }: VehiclePanelProps) {
  const { t } = useI18n();

  return (
    <div className="absolute top-4 right-16 z-[1000] hidden max-h-[calc(100%-2rem)] w-80 overflow-y-auto overscroll-contain rounded-2xl bg-surface/95 p-5 text-ink shadow-panel backdrop-blur-sm sm:block lg:w-96">
      <div className="mb-3 flex items-center gap-3">
        <LineBadge line={vehicle.line_number} className="px-3 py-1.5 text-lg" />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words text-[17px] font-bold leading-tight">{vehicle.headsign}</p>
          <VehicleMeta vehicle={vehicle} upcomingStops={upcomingStops} />
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 shrink-0 touch-manipulation cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-overlay/5 hover:text-ink active:bg-overlay/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
          aria-label={t.vehiclePanel.close}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" className="h-5 w-5">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <UpcomingStops key={vehicle.license_plate} query={upcomingStops} />
    </div>
  );
}
