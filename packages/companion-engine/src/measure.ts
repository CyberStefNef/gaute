import type { ViewInstance } from 'react-native';
import { measure, type AnimatedRef, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import type { Rect } from './types';

export type SurfaceMeasurement = { rect: Rect; baseline: number };
export type NativeSurfaceRef = {
  ref: AnimatedRef<ViewInstance>;
  scroll: SharedValue<number> | null;
  readOffset?: () => number;
};

/** One UI frame and one RN callback for all mounted platforms. */
export function measureSurfaceBatch(
  sources: readonly NativeSurfaceRef[],
): Promise<(SurfaceMeasurement | undefined)[]> {
  return new Promise((resolve) => {
    scheduleOnUI(() => {
      'worklet';
      const offsets = new Map<SharedValue<number>, number>();
      const values = sources.map(({ ref, scroll, readOffset }) => {
        let baseline = scroll ? offsets.get(scroll) : 0;
        if (baseline === undefined) {
          baseline = readOffset?.() ?? scroll?.value ?? 0;
          if (scroll) offsets.set(scroll, baseline);
        }
        const result = measure(ref);
        return result && result.width > 0 && result.height > 0
          ? {
              rect: {
                left: result.pageX,
                top: result.pageY,
                right: result.pageX + result.width,
                bottom: result.pageY + result.height,
              },
              baseline,
            }
          : undefined;
      });
      scheduleOnRN(resolve, values);
    });
  });
}
