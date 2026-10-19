// Boundary helpers adapted from react-shimeji 0.3.9 (MIT).
// See THIRD_PARTY_NOTICES.md for source, license declaration, and changes.
import type { Point, Rect } from './types';

export function clamp(value: number, minimum: number, maximum: number) {
  'worklet';
  return Math.min(Math.max(value, minimum), maximum);
}
export function isOnTop(point: Point, rect: Rect, tolerance = 1) {
  'worklet';
  return (
    point.x >= rect.left - tolerance &&
    point.x <= rect.right + tolerance &&
    Math.abs(point.y - rect.top) <= tolerance
  );
}
export function isOnSide(point: Point, rect: Rect, tolerance = 1) {
  'worklet';
  return (
    point.y >= rect.top - tolerance &&
    point.y <= rect.bottom + tolerance &&
    (Math.abs(point.x - rect.left) <= tolerance || Math.abs(point.x - rect.right) <= tolerance)
  );
}
export function validRect(rect: Rect) {
  return (
    [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite) &&
    rect.right > rect.left &&
    rect.bottom > rect.top
  );
}
export function clampPoint(point: Point, bounds: Rect): Point {
  'worklet';
  return {
    x: clamp(point.x, bounds.left, bounds.right),
    y: clamp(point.y, bounds.top, bounds.bottom),
  };
}
