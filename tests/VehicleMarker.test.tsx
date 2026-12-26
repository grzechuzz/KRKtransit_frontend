import { render } from '@testing-library/react';
import { MapContainer } from 'react-leaflet';
import { expect, it, vi } from 'vitest';
import VehicleMarker from '../src/components/VehicleMarker';
import type { Vehicle } from '../src/types/api';

function renderMarker(lineNumber: string) {
  const vehicle: Vehicle = {
    trip_id: 'trip', license_plate: 'DN041', line_number: lineNumber, headsign: 'Kampus',
    shape_id: null, latitude: 50.06, longitude: 19.94, bearing: 90, timestamp: '2026-11-04T12:00:00Z',
  };
  const { container } = render(
    <MapContainer center={[50.06, 19.94]} zoom={13}>
      <VehicleMarker vehicle={vehicle} isSelected={false} onSelect={vi.fn()} />
    </MapContainer>,
  );
  return container.querySelector('.live-vehicle')!;
}

it('shows the line number on the marker', () => {
  expect(renderMarker('304').querySelector('text')).toHaveTextContent('304');
});

it.each([
  '</text></svg><img src="x" onerror="alert(1)">',
  '<a href="https://example.com">1</a>',
  `1 & 2 "3" '4' &lt;`,
])('renders %s as plain text', lineNumber => {
  const marker = renderMarker(lineNumber);

  expect(marker.querySelector('text')?.textContent).toBe(lineNumber);
  expect(marker.querySelector('img, a')).toBeNull();
});
