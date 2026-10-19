import type { CompanionPixel } from './map-companion';

export const GAUTE_ACCOUNT_DURATION = 1100;
export const GAUTE_SHEET_DURATION = 1500;

/** The sheet and its passenger share one UI-thread clock. */
export function gauteSheetTop(progress: number, height: number) {
  'worklet';
  const t = Math.max(0, Math.min(1, progress / 0.4));
  return height * (1 - t) ** 3;
}

export function gauteInteractionPose(
  kind: 'account' | 'filters' | 'route' | 'invite',
  progress: number,
  origin: CompanionPixel,
  anchor: CompanionPixel,
  destination: CompanionPixel,
  ceiling: number,
  height: number,
  emergence: CompanionPixel = destination,
) {
  'worklet';
  const p = Math.max(0, Math.min(1, progress));
  if (kind === 'account') {
    if (p < 0.46) {
      const t = p / 0.46,
        travel = 1 - (1 - t) ** 2;
      return {
        x: origin.x + (anchor.x - origin.x) * travel,
        y: origin.y + (anchor.y + 16 - origin.y) * travel - Math.sin(Math.PI * t) * 56,
        scaleX: 1 - t * 0.94,
        scaleY: 1 - t * 0.94,
        rotation: t * 85,
        opacity: 1 - t ** 8,
      };
    }
    const t = Math.max(0, Math.min(1, (p - 0.56) / (1 - 0.56)));
    return {
      x: emergence.x + (destination.x - emergence.x) * t,
      y: emergence.y + (destination.y - emergence.y) * t - Math.sin(Math.PI * t) * 30,
      scaleX: 0.06 + t * 0.94,
      scaleY: 0.06 + t * 0.94,
      rotation: -35 * (1 - t),
      opacity: Math.min(1, t * 5),
    };
  }
  const foot = Math.max(ceiling + 10, Math.min(origin.y, gauteSheetTop(p, height) - 4));
  if (p < 0.5) {
    const squash = Math.max(0.24, Math.min(1, (foot - ceiling) / 42));
    return {
      x: origin.x,
      y: foot,
      scaleX: 1 + (1 - squash) * 0.7,
      scaleY: squash,
      rotation: 0,
      opacity: 1,
    };
  }
  const t = (p - 0.5) / 0.5,
    travel = 1 - (1 - t) ** 3,
    stretch = Math.min(1, t * 7);
  return {
    x: origin.x + (destination.x - origin.x) * travel,
    y: ceiling + 10 + (destination.y - ceiling - 10) * travel,
    scaleX: 1.532 - stretch * 0.532,
    scaleY: 0.24 + stretch * 0.76,
    rotation: 360 * travel,
    opacity: 1,
  };
}
