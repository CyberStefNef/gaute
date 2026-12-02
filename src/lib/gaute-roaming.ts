import type { ScrollExtent } from '@gaute/companion-engine';
import type { CompanionPixel, CompanionRect } from './map-companion';

/** Gaute's touch target and sprite sit in this square above his feet. */
export const GAUTE_SIZE = 48;
/** Matches the page column in `contentStyle`; margins beside it stay empty. */
const PAGE_WIDTH = 760;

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

/**
 * Whether Gaute standing at `feet` would cover a page's content or the fixed
 * controls below its scroll view. Only the empty end of a page is free.
 */
export function gauteCoversContent(feet: CompanionPixel, extent: ScrollExtent) {
  'worklet';
  const viewport = extent.viewport();
  if (!viewport || viewport.height <= 0) return false;
  const head = feet.y - GAUTE_SIZE;
  const bottom = viewport.pageY + viewport.height;
  // Above the page, in its header.
  if (feet.y <= viewport.pageY) return false;
  // Below the page is fixed chrome, such as a sheet's action footer.
  if (feet.y > bottom + 2) return true;
  const column = Math.min(viewport.width, PAGE_WIDTH);
  const left = viewport.pageX + (viewport.width - column) / 2;
  if (feet.x + GAUTE_SIZE / 2 <= left || feet.x - GAUTE_SIZE / 2 >= left + column) return false;
  const contentEnd = viewport.pageY + extent.height.get() - extent.inset - extent.offset.get();
  return contentEnd > head;
}
