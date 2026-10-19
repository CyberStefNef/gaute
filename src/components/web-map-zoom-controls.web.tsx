import { MapZoomControls } from '@/components/map-zoom-controls';
import type { Map } from 'maplibre-gl';
import { useEffect, useState, type RefObject } from 'react';

export function useWebMapZoomControls({
  map,
  bottomInset,
}: {
  map: RefObject<Map | null>;
  bottomInset?: number;
}) {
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
    update();
    instance.on('zoomend', update);
    return () => {
      instance.off('zoomend', update);
    };
  }, [map]);

  return (
    <MapZoomControls
      {...limits}
      bottomInset={bottomInset}
      onZoomIn={() => map.current?.zoomIn()}
      onZoomOut={() => map.current?.zoomOut()}
    />
  );
}
