import { clampPoint, isOnTop } from './geometry';
import { stepThrow } from './physics';
import type { Leg, Point, Rect } from './types';

/** A missing baseline means viewport space (for example the screen floor). */
export type MotionAnchor = { point: Point; baseline?: number };
export type MotionPlatform = { id: string; rect: Rect; baseline?: number };
export type MotionPlayback = {
  id: number;
  leg: Leg;
  from: MotionAnchor;
  to: MotionAnchor;
  elapsed: number;
};
export type MotionRuntime = {
  generation: number;
  support?: MotionAnchor;
  playback?: MotionPlayback;
  falling?: { vx: number; vy: number };
};
export type MotionCommand = Omit<MotionPlayback, 'elapsed'> & { generation: number };

export function motionAnchorPoint(anchor: MotionAnchor, offset: number): Point {
  'worklet';
  return {
    x: anchor.point.x,
    y: anchor.point.y - (anchor.baseline === undefined ? 0 : offset - anchor.baseline),
  };
}

/** Runs on UI: a canceled/dragged/flying actor cannot accept an old JS plan. */
export function installMotion(runtime: MotionRuntime, command: MotionCommand): MotionRuntime {
  'worklet';
  if (runtime.generation !== command.generation || runtime.falling) return runtime;
  return {
    generation: runtime.generation,
    playback: { ...command, elapsed: 0 },
  };
}

export function cancelMotion(runtime: MotionRuntime): MotionRuntime {
  'worklet';
  return { generation: runtime.generation + 1 };
}

export function motionPlatformRect(platform: MotionPlatform, offset: number): Rect {
  'worklet';
  const shift = platform.baseline === undefined ? 0 : offset - platform.baseline;
  return {
    ...platform.rect,
    top: platform.rect.top - shift,
    bottom: platform.rect.bottom - shift,
  };
}

/** One native frame, including support loss while JavaScript is unavailable. */
export function stepMotion(
  runtime: MotionRuntime,
  previous: Point,
  offset: number,
  elapsed: number,
  bounds: Rect,
  platforms: readonly MotionPlatform[],
): { runtime: MotionRuntime; point: Point; completed?: number; recovered?: boolean } {
  'worklet';
  if (runtime.falling) {
    const visible = platforms.map((platform) => motionPlatformRect(platform, offset));
    const body = stepThrow(
      { ...previous, ...runtime.falling, settled: false },
      bounds,
      visible,
      elapsed,
    );
    const point = { x: body.x, y: body.y };
    if (!body.settled)
      return { runtime: { ...runtime, falling: { vx: body.vx, vy: body.vy } }, point };
    const index = visible.findIndex((rect) => isOnTop(point, rect, 1));
    return {
      runtime: {
        generation: runtime.generation,
        support:
          index < 0
            ? undefined
            : {
                point,
                baseline: platforms[index].baseline === undefined ? undefined : offset,
              },
      },
      point,
      recovered: true,
    };
  }
  const playback = runtime.playback;
  let point = runtime.support ? motionAnchorPoint(runtime.support, offset) : previous;
  let next = runtime;
  let completed: number | undefined;
  if (playback) {
    const age = Math.min(playback.leg.duration, playback.elapsed + Math.max(0, elapsed));
    const t = playback.leg.duration > 0 ? age / playback.leg.duration : 1;
    const from = motionAnchorPoint(playback.from, offset);
    const to = motionAnchorPoint(playback.to, offset);
    point = {
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t - Math.sin(Math.PI * t) * playback.leg.arc,
    };
    next =
      t >= 1
        ? { generation: runtime.generation, support: playback.to }
        : { ...runtime, playback: { ...playback, elapsed: age } };
    if (t >= 1) completed = playback.id;
  }
  if (point.y < bounds.top - 1 || point.y > bounds.bottom + 1) {
    // Preserve the last visible feet before dropping. Clamping an offscreen
    // content coordinate into a header is not a physical landing.
    return {
      runtime: { generation: runtime.generation + 1, falling: { vx: 0, vy: 0 } },
      point: clampPoint(previous, bounds),
    };
  }
  return { runtime: next, point: clampPoint(point, bounds), completed };
}
