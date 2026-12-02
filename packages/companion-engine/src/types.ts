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
/**
 * Where a scroll view's content ends, so a host can keep its actor off content.
 * Values are read on the UI runtime; `viewport` measures in window coordinates.
 */
export type ScrollExtent = {
  /** The latest scroll offset reported by the scroll view's events. */
  offset: { get(): number };
  /** Content height, including the empty `inset` reserved at its end. */
  height: { get(): number };
  inset: number;
  viewport: () => { pageX: number; pageY: number; width: number; height: number } | null;
};
export type ScrollSource = Pick<ScrollBinding, 'offset' | 'activity' | 'readOffset'> & {
  extent?: ScrollExtent;
};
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
