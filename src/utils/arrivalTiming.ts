export type Tone = 'early' | 'positive' | 'warning' | 'delayed' | 'negative';

const MINUTE_MS = 60_000;

/** Match the minute precision of the two displayed times, retaining the date across midnight. */
export function delayMinutes(scheduled: string, predicted: string): number {
  return Math.floor(Date.parse(predicted) / MINUTE_MS) - Math.floor(Date.parse(scheduled) / MINUTE_MS);
}

/** Live forecasts use the minute difference shown in the panel. */
export function delayTone(minutes: number): Tone {
  if (minutes <= -2) return 'early';
  if (minutes > 6) return 'negative';
  if (minutes > 3) return 'delayed';
  if (minutes > 0) return 'warning';
  return 'positive';
}

/** Whole minutes left, rounded down; null once the arrival is over a minute past or an hour away. */
export function minutesUntil(arrival: string, now: number): number | null {
  const remaining = Date.parse(arrival) - now;
  if (remaining < -MINUTE_MS || remaining >= 60 * MINUTE_MS) return null;
  return Math.max(0, Math.floor(remaining / MINUTE_MS));
}
