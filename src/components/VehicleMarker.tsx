import { useEffect, useMemo, useRef } from 'react';
import { Marker } from 'react-leaflet';
import L from 'leaflet';
import { getLineColor } from './lineColors';
import { escapeHtml } from '../utils/escapeHtml';
import type { Vehicle } from '../types/api';

interface VehicleMarkerProps {
  vehicle: Vehicle;
  isSelected: boolean;
  selectedLine?: string;
  onSelect: (vehicle: Vehicle) => void;
}

function createVehicleIcon(lineNumber: string, isSelected: boolean, bearing: number | null) {
  const color = getLineColor(lineNumber);
  const ringColor = isSelected ? '#facc15' : '#fff';
  const circleSize = isSelected ? 36 : 28;
  const r = circleSize / 2;
  const fontSize = lineNumber.length > 2 ? 11 : 13;

  // Extra space for arrow
  const arrowLen = 10;
  const totalSize = circleSize + arrowLen * 2;
  const center = totalSize / 2;

  let arrowSvg = '';
  if (bearing !== null) {
    // Arrow tip position on the edge of the circle
    const arrowDist = r + arrowLen - 1;
    const rad = ((bearing - 90) * Math.PI) / 180;
    const tipX = center + Math.cos(rad) * arrowDist;
    const tipY = center + Math.sin(rad) * arrowDist;

    // Two base points spread perpendicular to the bearing
    const baseDist = r - 2;
    const spread = isSelected ? 0.48 : 0.35;
    const bx1 = center + Math.cos(rad - spread) * baseDist;
    const by1 = center + Math.sin(rad - spread) * baseDist;
    const bx2 = center + Math.cos(rad + spread) * baseDist;
    const by2 = center + Math.sin(rad + spread) * baseDist;

    const arrowStyle = isSelected
      ? `fill="${ringColor}" stroke="#0f172a" stroke-width="1.5" stroke-linejoin="round"`
      : `fill="${color}" opacity="0.9"`;
    arrowSvg = `<polygon points="${tipX},${tipY} ${bx1},${by1} ${bx2},${by2}" ${arrowStyle}/>`;
  }

  const svg = `
    <svg width="${totalSize}" height="${totalSize}" viewBox="0 0 ${totalSize} ${totalSize}" xmlns="http://www.w3.org/2000/svg">
      ${arrowSvg}
      ${isSelected ? `<circle cx="${center}" cy="${center}" r="${r + 0.25}" fill="none" stroke="#0f172a" stroke-width="1.5"/>` : ''}
      <circle cx="${center}" cy="${center}" r="${r - 2}" fill="${color}" stroke="${ringColor}" stroke-width="${isSelected ? 3 : 2}"/>
      <text x="${center}" y="${center + fontSize * 0.35}" text-anchor="middle" fill="white" font-size="${fontSize}" font-weight="700" font-family="system-ui, sans-serif">${escapeHtml(lineNumber)}</text>
    </svg>`;

  return L.divIcon({
    html: svg,
    className: isSelected ? 'live-vehicle is-selected' : 'live-vehicle',
    iconSize: [totalSize, totalSize],
    iconAnchor: [center, center],
  });
}

export default function VehicleMarker({ vehicle, isSelected, selectedLine, onSelect }: VehicleMarkerProps) {
  const marker = useRef<L.Marker>(null);
  const sameLine = vehicle.line_number === selectedLine;
  const dimmed = selectedLine != null && !sameLine;
  // Leaflet reuses the marker div when its SVG changes.
  useEffect(() => {
    marker.current?.getElement()?.toggleAttribute('data-dimmed', dimmed);
  }, [dimmed]);
  const icon = useMemo(
    () => createVehicleIcon(vehicle.line_number, isSelected, vehicle.bearing),
    [vehicle.line_number, isSelected, vehicle.bearing],
  );

  const position = useMemo<L.LatLngTuple>(
    () => [vehicle.latitude, vehicle.longitude],
    [vehicle.latitude, vehicle.longitude],
  );

  return (
    <Marker
      ref={marker}
      position={position}
      zIndexOffset={sameLine ? 2_000_000 : 0}
      icon={icon}
      eventHandlers={{ click: () => onSelect(vehicle) }}
    />
  );
}
