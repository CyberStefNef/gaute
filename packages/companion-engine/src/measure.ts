import type { ViewInstance } from 'react-native';
import { measure, type AnimatedRef, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import type { Rect } from './types';

export type SurfaceMeasurement = { rect: Rect; baseline: number };

/** Geometry and scroll offset must come from the same UI frame. */
export function measureSurface(
  ref: AnimatedRef<ViewInstance>,
  scroll: SharedValue<number> | null,
  readOffset?: () => number,
): Promise<SurfaceMeasurement | undefined> {
  return new Promise((resolve) => {
    scheduleOnUI(() => {
      'worklet';
      const result = measure(ref);
      scheduleOnRN(
        resolve,
        result && result.width > 0 && result.height > 0
          ? {
              rect: {
                left: result.pageX,
                top: result.pageY,
                right: result.pageX + result.width,
                bottom: result.pageY + result.height,
              },
              baseline: readOffset?.() ?? scroll?.value ?? 0,
            }
          : undefined,
      );
    });
  });
}
