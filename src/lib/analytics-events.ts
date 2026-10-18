export const FEATURE_EVENTS = [
  'route_started',
  'route_completed',
  'route_failed',
  'beer_added',
  'group_created',
  'group_joined',
  'route_saved',
  'share_started',
  'share_fallback',
] as const;
export type FeatureEvent = (typeof FEATURE_EVENTS)[number];
export function isFeatureEvent(value: string): value is FeatureEvent {
  return (FEATURE_EVENTS as readonly string[]).includes(value);
}
const listeners = new Set<(event: FeatureEvent) => void>();
export function recordFeature(event: string) {
  if (isFeatureEvent(event))
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        /* Analytics must never interrupt the user's action. */
      }
    }
}
export function subscribeFeatures(listener: (event: FeatureEvent) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
