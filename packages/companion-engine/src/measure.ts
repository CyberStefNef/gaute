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

type MeasurementJob = {
  sources: readonly NativeSurfaceRef[];
  resolve: (values: (SurfaceMeasurement | undefined)[]) => void;
  reject: (error: unknown) => void;
  abort: () => void;
};
const waiting: MeasurementJob[] = [];
let active = false;

/** A timeout ends the caller's wait, not a queued native worklet. Keep only one
 * round trip outstanding and remove cancelled requests before sending their refs. */
export function measureSurfaceBatch(
  sources: readonly NativeSurfaceRef[],
  signal?: AbortSignal,
): Promise<(SurfaceMeasurement | undefined)[]> {
  if (!sources.length || signal?.aborted) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return false;
      settled = true;
      signal?.removeEventListener('abort', job.abort);
      return true;
    };
    const job: MeasurementJob = {
      sources,
      resolve: (values) => {
        if (finish()) resolve(values);
      },
      reject: (error) => {
        if (finish()) reject(error);
      },
      abort: () => {
        const index = waiting.indexOf(job);
        if (index >= 0) waiting.splice(index, 1);
        if (finish()) resolve([]);
      },
    };
    signal?.addEventListener('abort', job.abort, { once: true });
    waiting.push(job);
    drainMeasurements();
  });
}

function drainMeasurements() {
  if (active) return;
  const job = waiting.shift();
  if (!job) return;
  active = true;
  void measureNativeBatch(job.sources)
    .then(job.resolve, job.reject)
    .finally(() => {
      active = false;
      drainMeasurements();
    });
}

/** One UI job and one RN callback for all mounted platforms. */
function measureNativeBatch(
  sources: readonly NativeSurfaceRef[],
): Promise<(SurfaceMeasurement | undefined)[]> {
  return new Promise((resolve) => {
    scheduleOnUI(() => {
      'worklet';
      const offsets = new Map<SharedValue<number>, number>();
      const values = sources.map(({ ref, scroll, readOffset }) => {
        try {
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
        } catch {
          // A view disappearing between capture and UI execution must not
          // strand the serial measurement queue or lose the other surfaces.
          return undefined;
        }
      });
      scheduleOnRN(resolve, values);
    });
  });
}
