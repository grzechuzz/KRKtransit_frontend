import { describe, expect, it } from 'vitest';
import { delayMinutes, delayTone, minutesUntil } from '../src/utils/arrivalTiming';
import { translations } from '../src/i18n-core';
import { getLineBadgeColor } from '../src/components/lineColors';

const at = (time: string) => `2026-11-04T10:${time}Z`;

describe('delayMinutes', () => {
  it('compares the displayed minutes without rounding seconds', () => {
    expect(delayMinutes(at('39:00'), at('40:35'))).toBe(1);
    expect(delayMinutes(at('40:59'), at('42:01'))).toBe(2);
    expect(delayMinutes(at('30:00'), at('32:59'))).toBe(2);
    expect(delayMinutes(at('32:59'), at('30:00'))).toBe(-2);
    expect(delayMinutes(at('40:59'), at('40:00'))).toBe(0);
  });

  it('keeps the correct sign across midnight', () => {
    const before = '2026-11-04T23:59:50+01:00';
    const after = '2026-11-05T00:01:05+01:00';
    expect(delayMinutes(before, after)).toBe(2);
    expect(delayMinutes(after, before)).toBe(-2);
  });
});

describe('delayTone', () => {
  it.each([
    [-20, 'early'], [-3, 'early'], [-2, 'early'], [-1, 'positive'], [0, 'positive'],
    [1, 'warning'], [2, 'warning'], [3, 'warning'],
    [4, 'delayed'], [5, 'delayed'], [6, 'delayed'], [7, 'negative'],
  ] as const)('%i min is %s', (minutes, tone) => {
    expect(delayTone(minutes)).toBe(tone);
  });
});

describe('minutesUntil', () => {
  const now = Date.parse(at('40:00'));

  it('rounds down so a passenger is never told to expect a vehicle later than it comes', () => {
    expect(minutesUntil(at('41:59'), now)).toBe(1);
    expect(minutesUntil(at('46:00'), now)).toBe(6);
  });

  it('reports an imminent or just-missed arrival as under a minute', () => {
    expect(minutesUntil(at('40:30'), now)).toBe(0);
    expect(minutesUntil(at('39:01'), now)).toBe(0);
  });

  it('hides arrivals well in the past or an hour or more away', () => {
    expect(minutesUntil(at('38:59'), now)).toBeNull();
    expect(minutesUntil('2026-11-04T11:40:00Z', now)).toBeNull();
    expect(minutesUntil('2026-11-04T11:39:59Z', now)).toBe(59);
  });
});

describe('vehicle update age', () => {
  it.each([
    [59, '59 s temu', '59s ago'],
    [60, '1 min 0 s temu', '1 min 0s ago'],
    [125, '2 min 5 s temu', '2 min 5s ago'],
  ] as const)('shows seconds for data %i s old', (seconds, pl, en) => {
    expect(translations.pl.vehiclePanel.updatedAgo(seconds)).toBe(pl);
    expect(translations.en.vehiclePanel.updatedAgo(seconds)).toBe(en);
  });
});

describe('getLineBadgeColor', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  it.each(['1', '139', '204', '304', '442', '503', '601', '704', '801', '904', 'A'])(
    'keeps white text on line %s readable', line => {
      expect(1.05 / (luminance(getLineBadgeColor(line)) + 0.05)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
