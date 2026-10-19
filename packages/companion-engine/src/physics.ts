import { clamp, clampPoint } from './geometry';
import type { Point, Rect } from './types';

export type ThrowBody = Point & { vx: number; vy: number; settled: boolean };

/** Top-down momentum and drag, with no gravity or floor attraction. */
export function stepGlide(body: ThrowBody, bounds: Rect, elapsedMs: number): ThrowBody {
  'worklet';
  if (body.settled) return body;
  let { x, y, vx, vy } = body;
  const duration = clamp(Number.isFinite(elapsedMs) ? elapsedMs : 0, 0, 64) / 1000;
  const count = Math.max(1, Math.ceil(duration / 0.008)),
    dt = duration / count;
  for (let step = 0; step < count; step++) {
    const drag = Math.exp(-2.7 * dt);
    x += (vx * (1 - drag)) / 2.7;
    y += (vy * (1 - drag)) / 2.7;
    vx *= drag;
    vy *= drag;
    if (x < bounds.left || x > bounds.right) {
      x = clamp(x, bounds.left, bounds.right);
      vx = x === bounds.left ? Math.abs(vx) * 0.6 : -Math.abs(vx) * 0.6;
    }
    if (y < bounds.top || y > bounds.bottom) {
      y = clamp(y, bounds.top, bounds.bottom);
      vy = y === bounds.top ? Math.abs(vy) * 0.6 : -Math.abs(vy) * 0.6;
    }
  }
  const settled = Math.hypot(vx, vy) < 8;
  return { x, y, vx: settled ? 0 : vx, vy: settled ? 0 : vy, settled };
}
export function launchThrow(point: Point, velocity: Point, bounds: Rect): ThrowBody {
  'worklet';
  const position = clampPoint(
    {
      x: Number.isFinite(point.x) ? point.x : (bounds.left + bounds.right) / 2,
      y: Number.isFinite(point.y) ? point.y : bounds.bottom,
    },
    bounds,
  );
  return {
    ...position,
    vx: clamp(Number.isFinite(velocity.x) ? velocity.x : 0, -1800, 1800),
    vy: clamp(Number.isFinite(velocity.y) ? velocity.y : 0, -1800, 1800),
    settled: false,
  };
}

/** Small bounded substeps prevent fast releases tunneling through thin ledges. */
export function stepThrow(
  body: ThrowBody,
  bounds: Rect,
  platforms: readonly Rect[],
  elapsedMs: number,
): ThrowBody {
  'worklet';
  let x = body.x,
    y = body.y,
    vx = body.vx,
    vy = body.vy,
    settled = body.settled;
  if (settled) return body;
  const duration = clamp(elapsedMs, 0, 64) / 1000;
  const count = Math.max(1, Math.ceil(duration / 0.008)),
    dt = duration / count;
  for (let step = 0; step < count; step++) {
    const oldX = x,
      oldY = y;
    vy += 1500 * dt;
    x += vx * dt;
    y += vy * dt;
    if (x < bounds.left) {
      x = bounds.left;
      vx = Math.abs(vx) * 0.68;
    }
    if (x > bounds.right) {
      x = bounds.right;
      vx = -Math.abs(vx) * 0.68;
    }
    if (y < bounds.top) {
      y = bounds.top;
      vy = Math.abs(vy) * 0.55;
    }
    let floor = bounds.bottom;
    if (vy >= 0)
      for (const rect of platforms) {
        if (rect.top < bounds.top || rect.top > bounds.bottom || oldY > rect.top || y < rect.top)
          continue;
        const t = (rect.top - oldY) / Math.max(0.0001, y - oldY);
        const contactX = oldX + (x - oldX) * t;
        if (contactX >= rect.left && contactX <= rect.right) floor = Math.min(floor, rect.top);
      }
    if (y >= floor) {
      y = floor;
      const bounce = Math.abs(vy) > 120;
      vy = bounce ? -Math.abs(vy) * 0.48 : 0;
      vx *= bounce ? 0.82 : Math.pow(0.08, dt);
      if (!bounce && Math.abs(vx) < 18) {
        vx = 0;
        settled = true;
        break;
      }
    }
  }
  return { x, y, vx, vy, settled };
}
