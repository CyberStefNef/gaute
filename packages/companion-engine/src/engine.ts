import { clamp, clampPoint, isOnTop, validRect } from './geometry';
import type { Journey, Leg, Point, Rect, Surface } from './types';
import type { BehaviorIntent } from './behavior';

/** Interpolated on the UI runtime on native; no React renders or DOM reads. */
export function sampleLeg(leg: Leg, progress: number): Point {
  'worklet';
  const t = clamp(progress, 0, 1);
  return {
    x: leg.from.x + (leg.to.x - leg.from.x) * t,
    y: leg.from.y + (leg.to.y - leg.from.y) * t - Math.sin(Math.PI * t) * leg.arc,
  };
}

/** A single owner for each journey. Canceled completions cannot restart movement. */
export class CompanionEngine {
  private generation = 0;
  private sequence = 0;
  private recent: string[] = [];
  private transitions = 0;
  private facing: 1 | -1 = 1;
  private disposed = false;
  private paused = false;
  private current?: { token: number; journey: Journey; index: number };
  constructor(private readonly options = { walkSpeed: 65, climbSpeed: 90, jumpHeight: 100 }) {}

  cancel() {
    this.generation++;
    this.current = undefined;
  }
  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.cancel();
  }
  dispose() {
    this.cancel();
    this.disposed = true;
  }
  plan(
    from: Point,
    bounds: Rect,
    surfaces: readonly Surface[],
    options: { intent?: BehaviorIntent | 'rest'; target?: string; strollDistance?: number } = {},
  ) {
    this.cancel();
    if (this.disposed || this.paused || !validRect(bounds)) return undefined;
    const point = clampPoint(
      {
        x: Number.isFinite(from.x) ? from.x : (bounds.left + bounds.right) / 2,
        y: Number.isFinite(from.y) ? from.y : bounds.bottom,
      },
      bounds,
    );
    const available = surfaces.filter(
      ({ rect }) =>
        validRect(rect) &&
        rect.right > bounds.left &&
        rect.left < bounds.right &&
        rect.top >= bounds.top &&
        rect.top < bounds.bottom - 12 &&
        rect.right - rect.left >= 36,
    );
    const grounded = available.find(({ rect }) => isOnTop(point, rect, 5));
    const reachable = available.filter(
      ({ rect, id }) =>
        id === grounded?.id ||
        rect.top > point.y + 14 ||
        (rect.top < point.y - 14 && rect.bottom >= point.y - this.options.jumpHeight),
    );
    // Unvisited but unreachable headers must not starve previously visited ledges.
    const fresh = reachable.filter(({ id }) => id !== grounded?.id && !this.recent.includes(id));
    const candidates = fresh.length ? fresh : reachable;
    // Visit the next higher surface, periodically exploring downwards or the floor.
    const higher = candidates
      .filter(
        ({ rect, id }) =>
          id !== grounded?.id &&
          rect.top < point.y - 14 &&
          rect.bottom >= point.y - this.options.jumpHeight,
      )
      .sort((a, b) => b.rect.top - a.rect.top);
    const lower = candidates
      .filter(({ rect }) => rect.top > point.y + 14)
      .sort((a, b) => a.rect.top - b.rect.top);
    const sequence = this.sequence++;
    const legs: Leg[] = [];
    let cursor = point;
    const add = (mode: Leg['mode'], to: Point, surfaceId?: string) => {
      const end = clampPoint(to, bounds);
      // Walking is always a horizontal surface motion. Height changes have
      // their own pose, even after a fractional measurement or interruption.
      if (mode === 'walk' && Math.abs(end.y - cursor.y) > 0.001)
        mode = end.y > cursor.y ? 'fall' : 'jump';
      const distance = Math.hypot(end.x - cursor.x, end.y - cursor.y);
      if (distance < 1) return;
      const duration =
        mode === 'jump' || mode === 'fall'
          ? clamp(distance * 2.2, 420, 900)
          : clamp(
              (distance / (mode === 'climb' ? this.options.climbSpeed : this.options.walkSpeed)) *
                1000,
              150,
              4500,
            );
      legs.push({
        mode,
        from: cursor,
        to: end,
        duration,
        arc:
          mode === 'jump'
            ? Math.min(
                this.options.jumpHeight * 0.7,
                distance * 0.4 + 22,
                Math.max(0, Math.min(cursor.y, end.y) - bounds.top),
              )
            : 0,
        facing:
          end.x === cursor.x
            ? cursor.x > (bounds.left + bounds.right) / 2
              ? mode === 'climb'
                ? 1
                : -1
              : mode === 'climb'
                ? -1
                : 1
            : end.x > cursor.x
              ? 1
              : -1,
        surfaceId,
      });
      this.facing = legs[legs.length - 1].facing;
      cursor = end;
    };
    if (options.intent === 'descend') {
      const wall =
        surfaces
          .filter(
            ({ rect }) =>
              validRect(rect) &&
              rect.top <= point.y + 5 &&
              rect.bottom > point.y + 12 &&
              point.x >= rect.left &&
              point.x <= rect.right &&
              (!grounded ||
                [rect.left + 18, rect.right - 18].some(
                  (edge) => edge >= grounded.rect.left && edge <= grounded.rect.right,
                )),
          )
          .sort((a, b) => b.rect.bottom - b.rect.top - (a.rect.bottom - a.rect.top))[0] ?? grounded;
      if (wall && wall.rect.bottom > point.y + 5 && point.y < bounds.bottom - 5) {
        const left = clamp(wall.rect.left + 18, bounds.left, bounds.right);
        const right = clamp(wall.rect.right - 18, left, bounds.right);
        const edge = Math.abs(point.x - left) < Math.abs(point.x - right) ? left : right;
        const landing = available
          .filter(({ rect }) => rect.top > point.y + 14 && edge >= rect.left && edge <= rect.right)
          .sort((a, b) => a.rect.top - b.rect.top)[0];
        const floor = landing?.rect.top ?? bounds.bottom;
        add(grounded ? 'walk' : 'jump', { x: edge, y: point.y }, wall.id);
        add('climb', { x: edge, y: Math.min(wall.rect.bottom, floor) }, wall.id);
        add('fall', { x: edge, y: floor }, landing?.id);
        return this.start({ legs, surface: landing });
      }
    }
    if (!grounded && point.y < bounds.bottom - 5) {
      // Release from a drag or a removed surface: land on the first top below the feet.
      const landing = available
        .filter(({ rect }) => rect.top >= point.y && point.x >= rect.left && point.x <= rect.right)
        .sort((a, b) => a.rect.top - b.rect.top)[0];
      add('fall', { x: point.x, y: landing?.rect.top ?? bounds.bottom }, landing?.id);
      return this.start({ legs, surface: landing });
    }
    if (
      options.intent === 'rest' ||
      options.intent === 'stroll' ||
      options.intent === 'recover' ||
      options.intent === 'descend'
    ) {
      if (options.intent === 'stroll') {
        const left = Math.max(bounds.left, (grounded?.rect.left ?? bounds.left) + 18);
        const right = Math.max(
          left,
          Math.min(bounds.right, (grounded?.rect.right ?? bounds.right) - 18),
        );
        const direction = cursor.x < (left + right) / 2 ? 1 : -1;
        add(
          'walk',
          {
            x: clamp(cursor.x + direction * (options.strollDistance ?? 65), left, right),
            y: grounded?.rect.top ?? bounds.bottom,
          },
          grounded?.id,
        );
      }
      if (!legs.length)
        legs.push({
          mode: 'idle',
          from: cursor,
          to: cursor,
          duration: 0,
          arc: 0,
          facing: this.facing,
          surfaceId: grounded?.id,
        });
      return this.start({ legs, surface: grounded });
    }
    const target =
      (options.target ? reachable.find((surface) => surface.id === options.target) : undefined) ??
      (this.transitions++ % 4 === 3
        ? (lower[0] ?? higher[0] ?? grounded)
        : (higher[0] ?? lower[0] ?? grounded));
    if (target)
      this.recent = [...this.recent.filter((id) => id !== target.id).slice(-5), target.id];
    if (target) {
      const rect = target.rect;
      const left = Math.max(bounds.left, rect.left + 18),
        right = Math.min(bounds.right, rect.right - 18);
      const landingX = clamp(
        rect.left + (rect.right - rect.left) * (sequence % 2 ? 0.7 : 0.3),
        left,
        Math.max(left, right),
      );
      const rise = cursor.y - rect.top;
      if (target.id === grounded?.id) add('walk', { x: landingX, y: rect.top }, target.id);
      else if (rise > this.options.jumpHeight) {
        // Reach the wall at its lower edge before climbing. Never climb empty air.
        const edge = Math.abs(cursor.x - left) < Math.abs(cursor.x - right) ? left : right;
        const wallBottom = Math.min(cursor.y, rect.bottom, bounds.bottom);
        const supported = !grounded || (edge >= grounded.rect.left && edge <= grounded.rect.right);
        if (supported) add('walk', { x: edge, y: cursor.y }, grounded?.id);
        add('jump', { x: edge, y: wallBottom }, target.id);
        add('climb', { x: edge, y: rect.top }, target.id);
        add('walk', { x: landingX, y: rect.top }, target.id);
      } else add('jump', { x: landingX, y: rect.top }, target.id);
    } else {
      add('walk', {
        x: bounds.left + (bounds.right - bounds.left) * (sequence % 2 ? 0.25 : 0.75),
        y: bounds.bottom,
      });
    }
    if (!legs.length) {
      legs.push({
        mode: 'idle',
        from: cursor,
        to: cursor,
        duration: 500,
        arc: 0,
        facing: this.facing,
        surfaceId: target?.id,
      });
    }
    return this.start({ legs, surface: target });
  }
  private start(journey: Journey) {
    const token = this.generation;
    this.current = { token, journey, index: 0 };
    return { token, leg: journey.legs[0], surface: journey.surface };
  }
  advance(token: number) {
    const current = this.current;
    if (!current || current.token !== token || this.disposed || this.paused) return undefined;
    const leg = current.journey.legs[++current.index];
    if (!leg) {
      this.current = undefined;
      return undefined;
    }
    return { token, leg, surface: current.journey.surface };
  }
}
