import type { CompanionRect } from './map-companion';

export function gauteRoamBounds(
  width: number,
  height: number,
  top: number,
  bottom: number,
): CompanionRect {
  const gutter = Math.max(0, (width - 760) / 2);
  return {
    left: gutter + 32,
    right: Math.max(gutter + 33, width - gutter - 32),
    top: Math.min(top + 88, height * 0.3),
    bottom: Math.max(top + 89, height - bottom - 8),
  };
}
