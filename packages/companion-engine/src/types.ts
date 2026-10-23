export type Point = { x: number; y: number };
export type Rect = { left: number; top: number; right: number; bottom: number };
export type Surface = { id: string; rect: Rect; label?: string; action?: () => void };
export type MotionMode = 'idle' | 'walk' | 'jump' | 'climb' | 'fall' | 'inspect';
export type Leg = {
  mode: MotionMode;
  from: Point;
  to: Point;
  duration: number;
  arc: number;
  facing: 1 | -1;
  surfaceId?: string;
};
export type Journey = { legs: Leg[]; surface?: Surface };

/** A reader can be a native shared value; the core never imports a renderer. */
export type ScrollBinding = {
  offset: { get(): number };
  baseline: number;
  activity?: { get(): import('./scroll-activity').ScrollActivity };
  readOffset?: () => number;
};
export type MeasuredSurface = Surface & { scroll?: ScrollBinding };
export type ScrollSource = Pick<ScrollBinding, 'offset' | 'activity' | 'readOffset'>;
export type SurfaceSource = {
  scope: () => string;
  measure: () => MeasuredSurface | undefined | Promise<MeasuredSurface | undefined>;
  batch?: SurfaceBatch;
};
/** A renderer may measure a mounted group in one native frame/round trip. */
export type SurfaceBatch = (
  sources: readonly SurfaceSource[],
  signal?: AbortSignal,
) => Promise<(MeasuredSurface | undefined)[]>;
