import { ZoomControl } from 'react-leaflet';

function zoomIcon(path: string) {
  return `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

export default function MapZoomControl() {
  return (
    <ZoomControl
      position="topright"
      zoomInText={zoomIcon('M3 10h14M10 3v14')}
      zoomOutText={zoomIcon('M3 10h14')}
    />
  );
}
