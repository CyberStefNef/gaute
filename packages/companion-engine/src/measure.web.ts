import type { ViewInstance } from 'react-native';
import type { AnimatedRef, SharedValue } from 'react-native-reanimated';
import type { SurfaceMeasurement } from './measure';

export function measureSurface(
  ref: AnimatedRef<ViewInstance>,
  scroll: SharedValue<number> | null,
  _readOffset?: () => number,
): Promise<SurfaceMeasurement | undefined> {
  const node = ref.current as unknown as HTMLElement | null;
  if (!node?.isConnected) return Promise.resolve(undefined);
  const rect = node.getBoundingClientRect();
  if (!rect.width || !rect.height) return Promise.resolve(undefined);
  let baseline = scroll?.get() ?? 0;
  let foundScroll = false;
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (/auto|scroll|hidden|clip/.test(style.overflowY)) {
      const clip = parent.getBoundingClientRect();
      // An obscured platform top cannot support the character.
      if (
        rect.top < clip.top - 1 ||
        rect.top >= clip.bottom ||
        rect.right <= clip.left ||
        rect.left >= clip.right
      )
        return Promise.resolve(undefined);
      if (!foundScroll && /auto|scroll/.test(style.overflowY)) {
        baseline = parent.scrollTop;
        foundScroll = true;
      }
    }
  }
  return Promise.resolve({
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    baseline,
  });
}
