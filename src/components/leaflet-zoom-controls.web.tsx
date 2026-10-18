import { MapZoomControls } from '@/components/map-zoom-controls';
import type { Map } from 'leaflet';
import { useEffect, useState, type RefObject } from 'react';

export function useLeafletZoomControls({ map }: { map: RefObject<Map | null> }) {
  const [limits, setLimits] = useState({ canZoomIn: true, canZoomOut: true });

  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const update = () =>
      setLimits({
        canZoomIn: instance.getZoom() < instance.getMaxZoom(),
        canZoomOut: instance.getZoom() > instance.getMinZoom(),
      });
    // Route maps set their initial view after mounting.
    instance.whenReady(update);
    instance.on('zoomend zoomlevelschange', update);
    return () => {
      instance.off('load zoomend zoomlevelschange', update);
    };
  }, [map]);

  return (
    <MapZoomControls
      {...limits}
      onZoomIn={() => map.current?.zoomIn()}
      onZoomOut={() => map.current?.zoomOut()}
    />
  );
}
