import { Suspense } from 'react';
import type { MapProps } from './beer-map';
import type { JourneyMapProps } from './journey-map';
import type { SocialMapProps } from './social-map-style';
import { LazyFeatureBoundary, retryableLazy } from './lazy-feature';

// MapLibre is over a megabyte of web JavaScript. Screens import maps from here
// so that Prices, Tonight and Friends start without it; the first map to render
// downloads every map view at once. Native bundles stay inline, as before.
const views = () => import('./map-views');
const LazyBeerMap = retryableLazy<MapProps>(() =>
  views().then((module) => ({ default: module.BeerMap })),
);
const LazyJourneyMap = retryableLazy<JourneyMapProps>(() =>
  views().then((module) => ({ default: module.JourneyMap })),
);
const LazySocialMap = retryableLazy<SocialMapProps>(() =>
  views().then((module) => ({ default: module.SocialMap })),
);
// The views share one chunk: a retry after a failed download retries every map.
function retryMaps() {
  LazyBeerMap.reset();
  LazyJourneyMap.reset();
  LazySocialMap.reset();
}

export function BeerMap(props: MapProps) {
  return (
    <LazyFeatureBoundary retry={retryMaps}>
      <Suspense fallback={null}>
        <LazyBeerMap {...props} />
      </Suspense>
    </LazyFeatureBoundary>
  );
}
export function JourneyMap(props: JourneyMapProps) {
  return (
    <LazyFeatureBoundary retry={retryMaps}>
      <Suspense fallback={null}>
        <LazyJourneyMap {...props} />
      </Suspense>
    </LazyFeatureBoundary>
  );
}
export function SocialMap(props: SocialMapProps) {
  return (
    <LazyFeatureBoundary retry={retryMaps}>
      <Suspense fallback={null}>
        <LazySocialMap {...props} />
      </Suspense>
    </LazyFeatureBoundary>
  );
}
