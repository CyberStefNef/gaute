import type { MeasuredSurface, Point, Rect } from './types';
import type { ScrollGesture } from './scroll-activity';

export type ScrollRescue = 'rocket' | 'parachute';
export type ScrollFlightBody = Point & { vx: number; vy: number };

/** A flight corridor, rather than a fixed destination in the middle. */
export function scrollRecoveryRegion(point: Point, bounds: Rect): Rect {
  'worklet';
  const width = bounds.right - bounds.left;
  const inset = width * 0.22;
  const span = Math.min(112, width * 0.34);
  const center = Math.max(
    bounds.left + inset + span / 2,
    Math.min(bounds.right - inset - span / 2, point.x),
  );
  return {
    left: center - span / 2,
    right: center + span / 2,
    top: bounds.top + (bounds.bottom - bounds.top) * 0.26,
    bottom: bounds.top + (bounds.bottom - bounds.top) * 0.64,
  };
}

/** Gravity/thrust, coherent gusts and air drag preserve momentum through turns. */
export function stepScrollRecovery(
  body: ScrollFlightBody,
  region: Rect,
  bounds: Rect,
  age: number,
  dt: number,
  mode: ScrollRescue,
): ScrollFlightBody {
  'worklet';
  const steps = Math.max(1, Math.ceil(Math.min(40, dt) / 8));
  const seconds = Math.max(0, Math.min(40, dt)) / 1000 / steps;
  let { x, y, vx, vy } = body;
  for (let i = 0; i < steps; i++) {
    const t = (age - dt + i * seconds * 1000) / 1000;
    const windX = Math.sin(t * 0.85) * 24 + Math.sin(t * 0.37 + 1) * 8;
    const windY = Math.sin(t * 0.7) * 40 + Math.sin(t * 0.31 + 1) * 16;
    // Soft walls steer inward before the outer viewport bounds are reached.
    const steerX = (Math.max(0, region.left + 18 - x) - Math.max(0, x - region.right + 18)) * 5;
    const steerY = (Math.max(0, region.top + 24 - y) - Math.max(0, y - region.bottom + 24)) * 2.5;
    const gravity = mode === 'parachute' ? 12 : -18;
    vx += (windX + steerX - vx * 1.1) * seconds;
    vy += (gravity + windY + steerY - vy * (mode === 'parachute' ? 1.5 : 1.1)) * seconds;
    vx = Math.max(-65, Math.min(65, vx));
    vy = Math.max(-180, Math.min(180, vy));
    x += vx * seconds;
    y += vy * seconds;
    if (x < bounds.left || x > bounds.right) {
      x = Math.max(bounds.left, Math.min(bounds.right, x));
      vx *= -0.2;
    }
    if (y < bounds.top || y > bounds.bottom) {
      y = Math.max(bounds.top, Math.min(bounds.bottom, y));
      vy *= -0.2;
    }
  }
  return { x, y, vx, vy };
}

/** Critically damped landing: keep flight momentum while braking onto the ledge. */
export function stepScrollLanding(
  body: ScrollFlightBody,
  target: Point,
  dt: number,
): ScrollFlightBody {
  'worklet';
  const steps = Math.max(1, Math.ceil(Math.min(40, dt) / 8));
  const seconds = Math.max(0, Math.min(40, dt)) / 1000 / steps;
  let { x, y, vx, vy } = body;
  for (let i = 0; i < steps; i++) {
    vx += ((target.x - x) * 36 - vx * 12) * seconds;
    vy += ((target.y - y) * 36 - vy * 12) * seconds;
    x += vx * seconds;
    y += vy * seconds;
  }
  return { x, y, vx, vy };
}

/** Only a nearby ledge can end recovery; a distant pill must not pull the actor across the page. */
export function scrollLandingSurface(
  point: Point,
  bounds: Rect,
  surfaces: MeasuredSurface[],
  mode: ScrollRescue,
): MeasuredSurface | undefined {
  return surfaces
    .filter(({ rect }) => {
      const left = Math.max(bounds.left, rect.left + 18);
      const right = Math.min(bounds.right, rect.right - 18);
      return (
        left <= right &&
        point.x >= left - 24 &&
        point.x <= right + 24 &&
        rect.top >= bounds.top &&
        rect.top <= bounds.bottom &&
        (mode === 'rocket' ? rect.top < point.y + 8 : rect.top > point.y - 8)
      );
    })
    .sort((a, b) => Math.abs(a.rect.top - point.y) - Math.abs(b.rect.top - point.y))[0];
}
/** Positive offset means the user is scrolling down the page. */
export function scrollRescueMode(velocity: number, distance: number): ScrollRescue | undefined {
  'worklet';
  if (distance < 160) return undefined;
  if (velocity > 1100) return 'parachute';
  if (velocity < -1100) return 'rocket';
  return undefined;
}

export function scrollGestureAction(gesture: ScrollGesture): ScrollRescue | 'descend' | undefined {
  'worklet';
  const rescue = scrollRescueMode(gesture.velocity, gesture.distance);
  if (rescue) return rescue;
  if (
    gesture.distance >= 12 &&
    (gesture.quiet >= 100 || (gesture.age >= 160 && Math.abs(gesture.velocity) < 700))
  )
    return 'descend';
  return undefined;
}
