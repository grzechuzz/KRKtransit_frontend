import { useState } from 'react';
import { CircleMarker, Tooltip, useMap, useMapEvent } from 'react-leaflet';
import { useTripStops } from '../hooks/useTripStops';
import MapStopDot from './MapStopDot';

interface TripStopsProps {
  tripId: string;
}

export default function TripStops({ tripId }: TripStopsProps) {
  const { data } = useTripStops(tripId);
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvent('zoomend', () => setZoom(map.getZoom()));
  const radius = Math.max(2, Math.min(6, zoom - 8));

  if (!data?.stops.length) return null;

  return (
    <>
      {data.stops.map((stop) => {
        if (stop.latitude == null || stop.longitude == null) return null;
        const stopNumber = stop.stop_desc?.trim();

        return (
          <span key={`${stop.stop_id}-${stop.sequence}`}>
            {/* Keep the larger tap target from dismissing the selected trip. */}
            <CircleMarker
              bubblingMouseEvents={false}
              center={[stop.latitude, stop.longitude]}
              radius={18}
              pathOptions={{
                fillOpacity: 0,
                opacity: 0,
                weight: 0,
              }}
            >
              <Tooltip pane="tooltipPane" direction="top" offset={[0, -10]}>
                <span className="text-sm font-medium">{stop.stop_name}{stopNumber ? ` ${stopNumber}` : ''}</span>
              </Tooltip>
            </CircleMarker>
            {/* Visible dot */}
            <MapStopDot center={[stop.latitude, stop.longitude]} radius={radius} />
          </span>
        );
      })}
    </>
  );
}
