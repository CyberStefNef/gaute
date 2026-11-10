import type { SceneRect } from './game-3d/scene3d-protocol';
/** A game cannot allocate a native surface larger than the device viewport. */
export function boundSceneViewport(
  rect: SceneRect,
  bounds: { width: number; height: number },
): SceneRect {
  const width = Math.max(1, bounds.width),
    height = Math.max(1, bounds.height);
  const x = Math.max(0, Math.min(width - 1, rect.x)),
    y = Math.max(0, Math.min(height - 1, rect.y));
  return {
    x,
    y,
    width: Math.max(1, Math.min(rect.width, width - x)),
    height: Math.max(1, Math.min(rect.height, height - y)),
  };
}
/** Reject bursts before parsing a large scene JSON message on the app thread. */
export function sceneTrafficGate(now: () => number = () => performance.now()) {
  let since = now(),
    messages = 0,
    units = 0;
  return (raw: string) => {
    const time = now();
    if (time - since >= 1000) {
      since = time;
      messages = 0;
      units = 0;
    }
    messages++;
    units += raw.length * 2;
    return messages <= 120 && units <= 8 * 1024 * 1024;
  };
}
