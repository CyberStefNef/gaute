import type { CompanionRect } from './map-companion';

export function gauteRoamBounds(
  width: number,
  height: number,
  top: number,
  bottom: number,
): CompanionRect {
  return {
    left: 24,
    right: Math.max(25, width - 24),
    top: Math.min(top + 88, height * 0.3),
    bottom: Math.max(top + 89, height - bottom - 8),
  };
}
