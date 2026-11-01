import {
  launchThrow,
  stepGlide,
  CompanionBehavior,
  TerrainContact,
  type TerrainSample,
  type TerrainKind,
  type ThrowBody,
} from '@gaute/companion-engine';

/** Geographic map actor. Camera movement never changes the user's map or selection. */
export type CompanionCoordinate = { latitude: number; longitude: number };
export type CompanionPixel = { x: number; y: number };
export type CompanionCamera = {
  center: readonly [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
};
export type CompanionSize = { width: number; height: number };
export type CompanionRect = { left: number; right: number; top: number; bottom: number };
export type CompanionVenue = CompanionCoordinate & {
  id: string;
  name: string;
  marker?: CompanionRect;
};
export type CompanionMode =
  | 'idle'
  | 'walk'
  | 'run'
  | 'inspect'
  | 'wave'
  | 'flip'
  | 'balance'
  | 'jump'
  | 'climb'
  | 'rocket'
  | 'parachute'
  | 'slide'
  | 'squash'
  | 'boat'
  | 'boat-inspect'
  | 'boat-wave'
  | 'boat-flip'
  | 'boat-balance'
  | 'board'
  | 'disembark';
type ReturnMode = 'run' | 'jump' | 'slide';
export const COMPANION_MODES: CompanionMode[] = [
  'squash',
  'idle',
  'walk',
  'run',
  'inspect',
  'wave',
  'flip',
  'balance',
  'jump',
  'slide',
  'climb',
  'rocket',
  'parachute',
  'boat',
  'boat-inspect',
  'boat-wave',
  'boat-flip',
  'boat-balance',
  'board',
  'disembark',
];
export const COMPANION_FRAME_COUNT = 8;
export const COMPANION_ATLAS_FRAME = 128;
// Extra transparent headroom fits equipment without scaling the character down.
export const COMPANION_ATLAS_FRAME_HEIGHT = 192;
export const COMPANION_ATLAS_GUTTER = 4;
export const COMPANION_ATLAS_STRIDE = COMPANION_ATLAS_FRAME + COMPANION_ATLAS_GUTTER * 2;
export const COMPANION_ATLAS_ROW_STRIDE = COMPANION_ATLAS_FRAME_HEIGHT + COMPANION_ATLAS_GUTTER * 2;
export const COMPANION_WALK_STRIDE = 24;
export const COMPANION_SPRITE_SIZE = 48;
export const COMPANION_HEADROOM = 56;
export const COMPANION_FOOT_ANCHOR = COMPANION_HEADROOM + COMPANION_SPRITE_SIZE;
export const COMPANION_MARKER_WIDTH = 112;
export const COMPANION_MARKER_HEIGHT = COMPANION_FOOT_ANCHOR + 4;
export type CompanionFrame = {
  coordinate: CompanionCoordinate;
  mode: CompanionMode;
  frame: number;
  facing: 1 | -1;
  venue?: CompanionVenue;
  paused: boolean;
  spriteSize: number;
  lift: number;
  terrain?: TerrainKind;
};
export type CompanionMapAdapter = {
  size: () => CompanionSize;
  project: (coordinate: CompanionCoordinate) => CompanionPixel | Promise<CompanionPixel>;
  unproject: (pixel: CompanionPixel) => CompanionCoordinate | Promise<CompanionCoordinate>;
  inspect: (id: string) => void;
  terrain?: (coordinate: CompanionCoordinate, zoom: number) => Promise<TerrainSample>;
};
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const validCoordinate = (at: CompanionCoordinate) =>
  Number.isFinite(at.latitude) && Math.abs(at.latitude) <= 90 && Number.isFinite(at.longitude);
const sameVenuePosition = (a: CompanionVenue, b: CompanionVenue) =>
  a.latitude === b.latitude &&
  a.longitude === b.longitude &&
  a.marker?.left === b.marker?.left &&
  a.marker?.right === b.marker?.right &&
  a.marker?.top === b.marker?.top &&
  a.marker?.bottom === b.marker?.bottom;
const distance = (a: CompanionPixel, b: CompanionPixel) => Math.hypot(a.x - b.x, a.y - b.y);
/** A small map inhabitant at city scale, with a little more detail at street scale. */
export const companionSpriteSize = (zoom: number) =>
  Math.round(clamp(32 + (zoom - 11) * 2.5, 32, COMPANION_SPRITE_SIZE));
/** Preferred area for autonomous targets, independent of user placement. */
export function companionRect(size: CompanionSize, bottomInset = 96): CompanionRect {
  const margin = Math.min(76, size.width * 0.28);
  const top = Math.min(90, size.height * 0.35);
  return {
    left: margin,
    right: Math.max(margin + 1, size.width - margin),
    top,
    bottom: Math.min(size.height - 36, Math.max(top + 1, size.height - bottomInset - 36)),
  };
}
/** User placement uses the whole canvas; roaming preferences are not walls. */
export function companionMapRect(size: CompanionSize): CompanionRect {
  return { left: 0, right: Math.max(0, size.width), top: 0, bottom: Math.max(0, size.height) };
}
export function companionInside(point: CompanionPixel, rect: CompanionRect): boolean {
  // A projection round trip can drift a fraction of a pixel across a safe-area edge.
  const epsilon = 0.25;
  return (
    point.x >= rect.left - epsilon &&
    point.x <= rect.right + epsilon &&
    point.y >= rect.top - epsilon &&
    point.y <= rect.bottom + epsilon
  );
}
export function companionClamp(point: CompanionPixel, rect: CompanionRect): CompanionPixel {
  return { x: clamp(point.x, rect.left, rect.right), y: clamp(point.y, rect.top, rect.bottom) };
}
/** Re-enter from an edge after a large pan, rather than spending minutes offscreen. */
export function companionReentry(point: CompanionPixel, size: CompanionSize, rect: CompanionRect) {
  const edge = companionClamp(point, rect);
  const center = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
  const destination = {
    x: center.x + (edge.x - center.x) * 0.6,
    y: center.y + (edge.y - center.y) * 0.6,
  };
  let start = { ...point };
  if (point.x < -44 || point.x > size.width + 44 || point.y < -44 || point.y > size.height + 80) {
    const viewportCenter = { x: size.width / 2, y: size.height / 2 };
    const dx = (point.x - viewportCenter.x) / size.width,
      dy = (point.y - viewportCenter.y) / size.height;
    start =
      Math.abs(dx) >= Math.abs(dy)
        ? { x: dx < 0 ? -42 : size.width + 42, y: destination.y }
        : { x: destination.x, y: dy < 0 ? -12 : size.height + 76 };
  }
  return {
    start,
    destination,
    duration: clamp((distance(start, destination) / 280) * 1000, 280, 1050),
  };
}
export function companionInspectionPoint(
  bar: CompanionPixel,
  rect: CompanionRect,
  spriteSize = 40,
  marker: CompanionRect = { left: -15, right: 15, top: -7, bottom: 17 },
): CompanionPixel | undefined {
  // The pointing fingertip is at (208, 108) in the sprite's 192px art box.
  // Put it 2px from the actual pill edge, at the same height as the price.
  const reach = spriteSize * (80 / 192);
  const y = bar.y + (marker.top + marker.bottom) / 2 + spriteSize * (120 / 192);
  for (const x of [bar.x + marker.left - reach - 2, bar.x + marker.right + reach + 2]) {
    const point = { x, y };
    if (companionInside(point, rect)) return point;
  }
  // An edge marker without room for the pose should not be "inspected" from afar.
  return undefined;
}
const mercatorY = (latitude: number) => {
  const sin = Math.sin((clamp(latitude, -85.05112878, 85.05112878) * Math.PI) / 180);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
};
/** Interpolate on the map plane, including the short route across the antimeridian. */
export function companionInterpolate(
  a: CompanionCoordinate,
  b: CompanionCoordinate,
  progress: number,
): CompanionCoordinate {
  const t = clamp(progress, 0, 1);
  const delta = ((b.longitude - a.longitude + 540) % 360) - 180;
  const longitude = ((a.longitude + delta * t + 540) % 360) - 180;
  const y = mercatorY(a.latitude) + (mercatorY(b.latitude) - mercatorY(a.latitude)) * t;
  return { longitude, latitude: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI };
}
type Journey = {
  from: CompanionCoordinate;
  to: CompanionCoordinate;
  start: number;
  duration: number;
  venue?: CompanionVenue;
  inspectFacing: 1 | -1;
  manual?: boolean;
  pixelsPerSecond: number;
  motion: 'walk' | ReturnMode;
  returning: boolean;
};
const journeyProgress = (journey: Journey, now: number) => {
  const linear = clamp((now - journey.start) / journey.duration, 0, 1);
  return journey.motion === 'slide' ? 1 - (1 - linear) ** 3 : linear;
};
type Configuration = {
  venues: CompanionVenue[];
  selected?: string;
  bottomInset?: number;
  size?: CompanionSize;
};

export class MapCompanion {
  private coordinate?: CompanionCoordinate;
  private journey?: Journey;
  private manualTarget?: CompanionCoordinate;
  private mode: CompanionMode = 'idle';
  private venue?: CompanionVenue;
  private facing: 1 | -1 = 1;
  private paused = false;
  private reduced = false;
  private active = true;
  private moving = false;
  private disposed = false;
  private busy = false;
  private epoch = 0;
  private holdUntil = 0;
  private sequence = 0;
  private zoom = 14;
  private modeStartedAt = 0;
  private reactionToken = -1;
  private motionLease = -1;
  private physicalLease = -1;
  private readonly behavior: CompanionBehavior;
  private readonly ownsBehavior: boolean;
  private greetings = 0;
  private returns = 0;
  private needsLanding = false;
  private selectedPending = false;
  private lastCameraChangeAt = 0;
  private cameraAnimationUntil = 0;
  private camera?: CompanionCamera;
  private panRequest?: object;
  private lastPanStepAt = 0;
  private recent: string[] = [];
  private configuration: Configuration = { venues: [] };
  private started = false;
  private timer?: ReturnType<typeof setInterval>;
  private lastFrame?: CompanionFrame;
  private readonly contact = new TerrainContact();
  private terrainKind: TerrainKind = 'unknown';
  private terrainRequest?: object;
  private terrainSampleAt = -Infinity;
  private physical?: {
    origin?: CompanionPixel;
    delta: CompanionPixel;
    released?: CompanionPixel;
    body?: ThrowBody;
    time: number;
  };

  constructor(
    private readonly map: CompanionMapAdapter,
    private readonly draw: (frame: CompanionFrame) => void,
    private readonly clock = Date.now,
    behavior?: CompanionBehavior,
    initialCoordinate?: CompanionCoordinate,
  ) {
    this.coordinate =
      initialCoordinate && validCoordinate(initialCoordinate) ? initialCoordinate : undefined;
    this.ownsBehavior = !behavior;
    this.behavior = behavior ?? new CompanionBehavior({ owner: 'map', manualNow: clock() });
  }

  start() {
    if (this.disposed || this.started) return;
    this.started = true;
    this.syncTimer();
    void this.refresh();
  }
  private syncTimer() {
    if (!this.started || this.disposed || !this.active || this.paused || this.reduced) {
      clearInterval(this.timer);
      this.timer = undefined;
    } else this.timer ??= setInterval(() => this.advance(), 50);
  }
  beginDrag() {
    if (!this.coordinate || !this.active || this.disposed || this.reduced) return;
    const lease = this.behavior.drag('map');
    if (lease === undefined) return;
    this.physicalLease = lease;
    this.invalidate();
    this.freeze();
    this.manualTarget = undefined;
    this.selectedPending = false;
    const token = this.epoch,
      state = { delta: { x: 0, y: 0 }, time: this.clock() } as NonNullable<
        MapCompanion['physical']
      >;
    this.physical = state;
    this.mode = 'wave';
    this.holdUntil = Infinity;
    void this.project(this.coordinate)
      .then((point) => {
        if (this.epoch === token && this.physical === state) {
          state.origin = point;
          this.advance();
        }
      })
      .catch(() => {
        if (this.epoch === token) {
          this.physical = undefined;
          this.holdUntil = 0;
          this.mode = 'idle';
          this.behavior.release('map', this.physicalLease);
          this.behavior.settled('map', this.physicalLease);
        }
      });
  }
  dragBy(delta: CompanionPixel) {
    if (this.physical && Number.isFinite(delta.x) && Number.isFinite(delta.y))
      this.physical.delta = delta;
  }
  endDrag(velocity: CompanionPixel) {
    if (!this.physical) return;
    this.behavior.release('map', this.physicalLease, 'slide');
    this.physical.released = velocity;
    this.physical.time = this.clock();
    this.advance();
  }
  private async advancePhysical(now: number) {
    const state = this.physical;
    if (!state?.origin || this.busy) return;
    const size = this.map.size();
    if (size.width < 1 || size.height < 1) return;
    const released = !!state.released;
    const token = this.epoch,
      rect = companionMapRect(size);
    let point = companionClamp(
      { x: state.origin.x + state.delta.x, y: state.origin.y + state.delta.y },
      rect,
    );
    if (state.released) {
      state.body ??= launchThrow(point, state.released, rect);
      state.body = stepGlide(state.body, rect, now - state.time);
      state.time = now;
      point = state.body;
    }
    this.busy = true;
    try {
      const coordinate = await this.unproject(point);
      if (this.epoch !== token || this.physical !== state || !this.usable()) return;
      if (!released && state.released) return;
      this.coordinate = coordinate;
      this.mode = state.released ? 'slide' : 'wave';
      if (state.body?.vx) this.facing = state.body.vx > 0 ? 1 : -1;
      if (state.body?.settled) {
        this.physical = undefined;
        this.mode = 'idle';
        this.behavior.settled('map', this.physicalLease);
        this.holdUntil = now;
        if (this.selectedPending) {
          this.behavior.focus('map', this.configuration.selected);
          void this.refresh();
        }
      }
      this.emit(now);
    } catch {
      if (this.epoch === token) {
        this.physical = undefined;
        this.mode = 'idle';
        this.behavior.settled('map', this.physicalLease);
        this.holdUntil = now + 250;
      }
    } finally {
      if (this.epoch === token) this.busy = false;
    }
  }
  dispose() {
    this.disposed = true;
    this.started = false;
    if (this.ownsBehavior) this.behavior.dispose();
    this.epoch++;
    this.panRequest = undefined;
    this.syncTimer();
  }
  configure(next: Configuration) {
    if (this.disposed) return;
    const previous = this.configuration;
    const selectionChanged = next.selected !== previous.selected;
    const changed =
      selectionChanged ||
      next.bottomInset !== previous.bottomInset ||
      next.size?.width !== previous.size?.width ||
      next.size?.height !== previous.size?.height;
    const refreshInterrupted = this.busy;
    const oldVenues = new Map(previous.venues.map((venue) => [venue.id, venue]));
    const venuesChanged =
      next.venues.length !== previous.venues.length ||
      next.venues.some((venue) => {
        const old = oldVenues.get(venue.id);
        return !old || !sameVenuePosition(old, venue);
      });
    if (selectionChanged) {
      this.selectedPending = !!next.selected;
      if (next.selected) this.manualTarget = undefined;
    }
    this.configuration = next;
    const heldByUser =
      !!this.physical && ['dragging', 'throwing'].includes(this.behavior.getSnapshot().phase);
    if ((changed || venuesChanged) && !heldByUser) this.invalidate();
    if (selectionChanged && next.selected && !heldByUser) {
      this.behavior.focus('map', next.selected);
      // A deliberate selection interrupts roaming, tricks and edge returns.
      // Keep the current position, but remove any old bubble or airborne pose.
      this.freeze();
      this.holdUntil = 0;
      this.needsLanding = false;
      if (!this.paused && !this.reduced) this.mode = 'run';
      this.emit(this.clock());
    }
    const inspecting = this.venue ?? this.journey?.venue;
    if (inspecting) {
      const replacement = next.venues.find((venue) => venue.id === inspecting.id);
      if (!replacement || !sameVenuePosition(inspecting, replacement)) {
        this.freeze();
        this.holdUntil = 0;
      } else {
        if (this.venue) this.venue = replacement;
        if (this.journey?.venue) this.journey.venue = replacement;
      }
      this.emit(this.clock());
    }
    // Marker groups change when a pan ends. Invalidating the previous projection
    // must also replace it, even when no bar is explicitly selected.
    if (
      !heldByUser &&
      (changed ||
        !this.coordinate ||
        (venuesChanged && (this.selectedPending || refreshInterrupted)))
    )
      void this.refresh();
  }
  setActive(active: boolean) {
    if (this.active === active || this.disposed) return;
    this.freeze();
    this.active = active;
    this.behavior.advance(this.clock());
    if (this.ownsBehavior) this.behavior.configure({ active });
    else if (active) this.behavior.cancel('map', this.motionLease);
    this.invalidate();
    if (!active) {
      this.moving = false;
      this.cameraAnimationUntil = 0;
    }
    this.syncTimer();
    if (active) {
      this.emit(this.clock());
      if (this.started) void this.refresh();
      else this.start();
    }
  }
  setReducedMotion(reduced: boolean) {
    if (this.disposed || this.reduced === reduced) return;
    this.invalidate();
    this.reduced = reduced;
    this.behavior.advance(this.clock());
    this.behavior.configure({ reduced });
    if (reduced) this.freeze();
    this.syncTimer();
    this.emit(this.clock());
    void this.refresh();
  }
  setZoom(zoom: number) {
    if (!Number.isFinite(zoom) || this.disposed || this.zoom === zoom) return;
    const changedSize = companionSpriteSize(this.zoom) !== companionSpriteSize(zoom);
    this.zoom = zoom;
    if (changedSize && this.mode === 'inspect') {
      this.invalidate();
      this.freeze();
      this.holdUntil = 0;
    }
    this.emit(this.clock());
  }
  cameraMoving(camera?: CompanionCamera) {
    if (this.disposed || !this.active) return;
    if (camera) {
      const last = this.camera;
      if (
        last &&
        last.center[0] === camera.center[0] &&
        last.center[1] === camera.center[1] &&
        last.zoom === camera.zoom &&
        last.bearing === camera.bearing &&
        last.pitch === camera.pitch
      )
        return;
      this.camera = { ...camera, center: [...camera.center] };
    }
    this.lastCameraChangeAt = this.clock();
    if (this.moving) return;
    const lease = this.behavior.scroll('map', 'run');
    if (lease === undefined && !this.paused && !this.reduced) return;
    this.freeze();
    this.moving = true;
    this.invalidate();
    this.selectedPending = !!this.configuration.selected;
    this.lastPanStepAt = this.clock() - 50;
    this.manualTarget = undefined;
    this.venue = undefined;
    this.mode = this.paused || this.reduced ? 'idle' : 'run';
    this.emit(this.clock());
  }
  cameraAnimationStarted() {
    if (this.disposed || !this.active) return;
    this.cameraMoving();
    // Camera projection changes throughout an animated zoom. Recover safely if
    // an interrupted animation loses its end event.
    this.cameraAnimationUntil = this.clock() + 1500;
  }
  cameraSettled() {
    if (this.disposed || !this.active) return;
    if (!this.moving) {
      if (!this.coordinate) void this.refresh();
      return;
    }
    this.moving = false;
    this.behavior.focus('map', undefined, 'recover');
    this.cameraAnimationUntil = 0;
    this.invalidate();
    this.freeze();
    this.emit(this.clock());
    void this.refresh();
  }
  /** One projection round trip at a time, including on the asynchronous native map. */
  private async followCamera(now: number) {
    if (
      this.panRequest ||
      !this.coordinate ||
      this.paused ||
      this.reduced ||
      now - this.lastPanStepAt < 40
    )
      return;
    const request = {},
      token = this.epoch;
    this.panRequest = request;
    const elapsed = clamp(now - this.lastPanStepAt, 16, 150);
    this.lastPanStepAt = now;
    const current = () =>
      token === this.epoch &&
      this.moving &&
      this.active &&
      !this.disposed &&
      !this.paused &&
      !this.reduced;
    try {
      const size = this.map.size();
      if (size.width < 160 || size.height < 150) return;
      const point = await this.project(this.coordinate);
      if (!current()) return;
      const rect = companionRect(size, this.configuration.bottomInset);
      const selected = this.selectedPending
        ? this.configuration.venues.find((venue) => venue.id === this.configuration.selected)
        : undefined;
      const selectedPoint =
        selected && validCoordinate(selected) ? await this.project(selected) : undefined;
      const destination = selectedPoint
        ? (companionInspectionPoint(
            selectedPoint,
            rect,
            companionSpriteSize(this.zoom),
            selected!.marker,
          ) ?? companionClamp(selectedPoint, rect))
        : undefined;
      if (!current()) return;
      const outside = !companionInside(point, companionMapRect(size));
      const recovery = companionReentry(point, size, rect);
      const start = outside ? recovery.start : point;
      // Keep his geographic position while safely inside the map. Only chase
      // when an edge has swept past him; otherwise he looks glued to the screen.
      if (!outside && !destination) return;
      const target = destination ?? recovery.destination;
      const length = distance(start, target);
      const rebased = distance(start, point) > 1;
      const step = Math.min(
        length,
        Math.max((elapsed / 1000) * (destination ? 560 : 320), rebased ? 64 : 0),
      );
      const amount = length > 0 ? step / length : 0;
      const next = await this.unproject({
        x: start.x + (target.x - start.x) * amount,
        y: start.y + (target.y - start.y) * amount,
      });
      if (!current()) return;
      this.needsLanding ||= outside;
      this.coordinate = next;
      if (length > 4) this.facing = target.x >= start.x ? 1 : -1;
      this.mode = 'run';
      this.emit(this.clock());
    } catch {
      // The next animation tick retries when the map has another camera frame.
    } finally {
      if (this.panRequest === request) this.panRequest = undefined;
    }
  }
  interact() {
    if (this.disposed || !this.active || this.moving) return;
    if (this.paused) {
      this.togglePause();
      return;
    }
    if (this.mode === 'inspect' && this.venue) {
      this.map.inspect(this.venue.id);
      return;
    }
    const response = this.greetings++ % 3;
    this.react(response === 0 ? 'wave' : response === 1 ? 'flip' : 'balance');
  }
  react(mode: 'wave' | 'flip' | 'balance' | 'slide') {
    if (!this.usable() || this.paused) return;
    const state = this.behavior.getSnapshot();
    if (!(state.phase === 'reacting' && state.mode === mode) && !this.behavior.react('map', mode))
      return;
    this.invalidate();
    this.manualTarget = undefined;
    this.freeze();
    this.mode = this.reduced ? 'idle' : mode;
    this.modeStartedAt = this.clock();
    this.holdUntil = this.clock() + this.behavior.policy.reactionMs;
    this.reactionToken = this.behavior.getSnapshot().token;
    this.emit(this.clock());
  }
  togglePause() {
    if (this.disposed || !this.active) return;
    this.setPaused(!this.paused);
  }
  setPaused(paused: boolean) {
    if (this.disposed || paused === this.paused) return;
    this.invalidate();
    this.manualTarget = undefined;
    this.freeze();
    this.paused = paused;
    this.behavior.advance(this.clock());
    this.behavior.configure({ paused: this.paused });
    this.venue = undefined;
    this.holdUntil = this.clock() + 500;
    if (paused) {
      this.moving = false;
      this.cameraAnimationUntil = 0;
    }
    this.syncTimer();
    this.emit(this.clock());
    if (!this.paused && this.selectedPending) {
      this.holdUntil = 0;
      this.behavior.focus('map', this.configuration.selected);
      void this.refresh();
    }
  }
  async walkTo(coordinate: CompanionCoordinate) {
    if (!this.usable() || this.paused || !this.coordinate || !validCoordinate(coordinate)) return;
    if (!this.behavior.focus('map')) return;
    const token = this.invalidate();
    this.freeze();
    this.selectedPending = false;
    this.paused = false;
    this.manualTarget = coordinate;
    this.busy = true;
    this.emit(this.clock());
    try {
      await this.walkToPoint(coordinate, token);
    } finally {
      if (this.current(token)) this.busy = false;
    }
  }
  private async walkToPoint(coordinate: CompanionCoordinate, token: number) {
    if (!this.coordinate) return;
    try {
      const [from, point] = await Promise.all([
        this.project(this.coordinate),
        this.project(coordinate),
      ]);
      if (!this.current(token)) return;
      const size = this.map.size();
      const rect = companionMapRect(size);
      const safe = companionClamp(point, rect);
      const outside = !companionInside(from, rect);
      const start = outside ? companionReentry(from, size, rect).start : from;
      const [to, origin] = await Promise.all([
        this.unproject(safe),
        outside ? this.unproject(start) : this.coordinate,
      ]);
      if (!this.current(token)) return;
      this.coordinate = origin;
      this.needsLanding = false;
      this.travel(
        to,
        start,
        safe,
        undefined,
        outside ? clamp((distance(start, safe) / 560) * 1000, 180, 750) : undefined,
      );
      if (this.journey) this.journey.manual = true;
    } catch {
      if (this.current(token)) this.holdUntil = this.clock() + 250;
    }
  }
  async refresh() {
    if (!this.usable()) return;
    const size = this.map.size();
    if (size.width < 160 || size.height < 150) return;
    const token = ++this.epoch;
    this.busy = true;
    const rect = companionRect(size, this.configuration.bottomInset);
    const world = companionMapRect(size);
    try {
      if (!this.coordinate) {
        const at = await this.unproject({
          x: (rect.left + rect.right) / 2,
          y: (rect.top + rect.bottom) / 2,
        });
        if (!this.current(token)) return;
        this.coordinate = at;
        this.holdUntil = this.clock() + 200;
        this.emit(this.clock());
      }
      if (this.journey && !this.needsLanding) {
        const journey = this.journey;
        const destination = await this.project(journey.to);
        if (!this.current(token) || this.journey !== journey) return;
        const keepDestination =
          journey.returning ||
          !this.selectedPending ||
          journey.venue?.id === this.configuration.selected;
        if (companionInside(destination, world) && keepDestination) return;
        this.freeze();
        this.holdUntil = 0;
        this.emit(this.clock());
      }
      let point = await this.project(this.coordinate!);
      if (!this.current(token)) return;
      if (this.behavior.getSnapshot().phase === 'navigating') {
        // The overlay flies to this exact geographic position. Do not start a
        // reentry journey or inspect a pin while the map handoff owns motion.
        if (!companionInside(point, world)) {
          const at = await this.unproject({
            x: (rect.left + rect.right) / 2,
            y: (rect.top + rect.bottom) / 2,
          });
          if (!this.current(token)) return;
          this.coordinate = at;
        }
        this.emit(this.clock());
        return;
      }
      if (this.selectedPending && !this.paused) {
        // Head straight to the chosen pill instead of landing elsewhere first.
        if (!companionInside(point, world)) {
          const start = companionReentry(point, size, rect).start;
          const coordinate = await this.unproject(start);
          if (!this.current(token)) return;
          this.coordinate = coordinate;
          point = start;
        }
        await this.plan(token, point, rect, true);
        if (!this.current(token)) return;
        if (this.journey || !this.selectedPending) {
          this.needsLanding = false;
          return;
        }
      }
      if (!companionInside(point, world) || this.needsLanding) {
        const recovery = companionReentry(point, size, rect);
        const [from, to] = await Promise.all([
          this.unproject(recovery.start),
          this.unproject(recovery.destination),
        ]);
        if (!this.current(token)) return;
        this.coordinate = from;
        this.needsLanding = false;
        if (this.reduced || this.paused) {
          this.coordinate = to;
          this.mode = 'idle';
          this.emit(this.clock());
          return;
        }
        const motion: ReturnMode = (['jump', 'slide', 'run'] as const)[this.returns++ % 3];
        const duration = Math.max(recovery.duration, motion === 'run' ? 280 : 1000);
        this.travel(
          to,
          recovery.start,
          recovery.destination,
          undefined,
          duration,
          undefined,
          motion,
        );
      } else if (this.manualTarget) {
        await this.walkToPoint(this.manualTarget, token);
      }
    } catch {
      if (this.current(token)) {
        this.freeze();
        this.behavior.cancel('map', this.motionLease);
        this.holdUntil = this.clock() + 250;
        this.emit(this.clock());
      }
    } finally {
      if (token === this.epoch) this.busy = false;
    }
  }
  advance(now = this.clock()) {
    if (!this.active || this.disposed) return;
    this.behavior.advance(now);
    const behavior = this.behavior.getSnapshot();
    if (
      behavior.owner !== 'map' ||
      behavior.phase === 'navigating' ||
      behavior.phase === 'inactive'
    ) {
      if (this.journey || this.physical || this.mode !== 'idle') {
        this.invalidate();
        this.freeze();
        this.emit(now);
      }
      return;
    }
    if (behavior.phase === 'reacting' && !this.paused && !this.reduced) {
      if (this.reactionToken !== behavior.token) {
        this.invalidate();
        this.freeze();
        this.reactionToken = behavior.token;
        this.modeStartedAt = now;
        this.holdUntil = now + this.behavior.policy.reactionMs;
      }
      this.mode = behavior.mode as CompanionMode;
      this.emit(now);
      return;
    }
    if (this.journey && (behavior.phase !== 'moving' || this.motionLease !== behavior.token)) {
      this.invalidate();
      this.freeze();
    }
    if (
      !this.journey &&
      !this.physical &&
      !this.moving &&
      ['resting', 'settling', 'paused', 'reduced', 'inspecting'].includes(behavior.phase)
    ) {
      this.mode =
        (behavior.phase === 'inspecting' || this.reduced) && this.venue ? 'inspect' : 'idle';
    }
    // A finger can stop moving without being lifted. Camera events, rather
    // than release events, decide when it is safe to finish the return.
    if (this.moving && now >= this.cameraAnimationUntil && now - this.lastCameraChangeAt >= 180) {
      this.cameraSettled();
      return;
    }
    if (!this.coordinate) {
      if (!this.busy && !this.moving && now >= this.holdUntil) void this.refresh();
      return;
    }
    const size = this.map.size();
    if (size.width < 160 || size.height < 150) {
      if (this.busy || this.journey || this.mode !== 'idle') {
        this.invalidate();
        this.freeze();
        this.holdUntil = 0;
        this.emit(now);
      }
      return;
    }
    if (this.moving) {
      this.mode = this.paused || this.reduced ? 'idle' : 'run';
      this.emit(now);
      void this.followCamera(now);
      return;
    }
    if (this.physical) {
      void this.advancePhysical(now);
      return;
    }
    if (this.journey) {
      const journey = this.journey;
      const progress = clamp((now - journey.start) / journey.duration, 0, 1);
      this.coordinate = companionInterpolate(
        journey.from,
        journey.to,
        journeyProgress(journey, now),
      );
      if (progress === 1) {
        this.journey = undefined;
        if (journey.manual) this.manualTarget = undefined;
        this.venue = journey.venue;
        this.behavior.complete('map', this.motionLease, journey.venue?.id);
        this.mode =
          this.behavior.getSnapshot().phase === 'inspecting' && journey.venue ? 'inspect' : 'idle';
        this.facing = journey.inspectFacing;
        this.holdUntil = now;
        if (journey.venue) this.recent = [...this.recent.slice(-3), journey.venue.id];
        if (!journey.manual && this.manualTarget) void this.walkTo(this.manualTarget);
      }
    }
    this.emit(now);
    if (
      !this.journey &&
      now >= this.holdUntil &&
      !this.paused &&
      !this.reduced &&
      !this.busy &&
      this.behavior.getSnapshot().phase === 'ready'
    ) {
      const token = this.epoch;
      this.busy = true;
      if (this.manualTarget) {
        void this.walkToPoint(this.manualTarget, token).finally(() => {
          if (this.current(token)) this.busy = false;
        });
        return;
      }
      void Promise.resolve()
        .then(() => this.project(this.coordinate!))
        .then((point) =>
          this.plan(token, point, companionRect(this.map.size(), this.configuration.bottomInset)),
        )
        .catch(() => {})
        .finally(() => {
          if (this.current(token)) this.busy = false;
        });
    }
  }
  private async project(coordinate: CompanionCoordinate): Promise<CompanionPixel> {
    if (!validCoordinate(coordinate)) throw new Error('Invalid companion coordinate');
    const point = await this.map.project(coordinate);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
      throw new Error('Map projection is unavailable');
    return point;
  }
  private async unproject(pixel: CompanionPixel): Promise<CompanionCoordinate> {
    const coordinate = await this.map.unproject(pixel);
    if (!validCoordinate(coordinate)) throw new Error('Map coordinate is unavailable');
    return coordinate;
  }
  private invalidate() {
    if (this.physical) this.holdUntil = 0;
    this.physical = undefined;
    this.busy = false;
    this.panRequest = undefined;
    return ++this.epoch;
  }
  private usable() {
    return this.active && !this.moving && !this.disposed;
  }
  private current(token: number) {
    return token === this.epoch && this.usable();
  }
  private freeze() {
    // Keep an unfinished explicit visit across pause, lifecycle, layout and
    // bridge interruptions. The destination is replanned against the live map.
    const target = this.venue ?? this.journey?.venue;
    if (this.configuration.selected && target?.id === this.configuration.selected)
      this.selectedPending = true;
    if (this.journey)
      this.coordinate = companionInterpolate(
        this.journey.from,
        this.journey.to,
        journeyProgress(this.journey, this.clock()),
      );
    this.journey = undefined;
    this.mode = 'idle';
    this.venue = undefined;
    // Layout/marker updates can interrupt a journey without issuing another
    // behavior command. Release its lease so the next tick can plan again.
    this.behavior.cancel('map', this.motionLease);
  }
  private emit(now: number) {
    if (!this.coordinate || !this.active || this.disposed) return;
    this.sampleTerrain(now);
    let mode = this.reduced && this.mode !== 'inspect' ? 'idle' : this.mode;
    const grounded = this.physical
      ? !!this.physical.released
      : !['jump', 'climb', 'slide', 'rocket', 'parachute'].includes(this.mode);
    const transition = now - this.contact.changedAt;
    const boatReaction = {
      inspect: 'boat-inspect',
      wave: 'boat-wave',
      flip: 'boat-flip',
      balance: 'boat-balance',
    } as const;
    if (grounded && this.contact.afloat) {
      mode =
        !this.paused && !this.reduced && transition < 350
          ? 'board'
          : (boatReaction[this.mode as keyof typeof boatReaction] ?? 'boat');
    } else if (grounded && !this.paused && !this.reduced && transition < 280) mode = 'disembark';
    let frame =
      this.reduced || this.paused || (mode === 'idle' && now % 6000 < 5700)
        ? 0
        : ((Math.floor(now / (mode === 'run' ? 65 : 110)) % COMPANION_FRAME_COUNT) +
            COMPANION_FRAME_COUNT) %
          COMPANION_FRAME_COUNT;
    if (!this.reduced && this.journey && mode === 'walk') {
      const cyclePixels = (4 * COMPANION_WALK_STRIDE * companionSpriteSize(this.zoom)) / 192;
      frame =
        Math.floor(
          (Math.max(0, now - this.journey.start) * this.journey.pixelsPerSecond * 8) /
            (1000 * cyclePixels),
        ) % 8;
    } else if (!this.reduced && (this.mode === 'flip' || this.mode === 'balance')) {
      frame = Math.min(
        7,
        Math.floor(
          clamp((now - this.modeStartedAt) / (this.holdUntil - this.modeStartedAt), 0, 1) * 8,
        ),
      );
    } else if (!this.reduced && this.journey && (mode === 'jump' || mode === 'slide')) {
      frame = Math.min(
        7,
        Math.floor(clamp((now - this.journey.start) / this.journey.duration, 0, 1) * 8),
      );
    }
    if (mode === 'board' || mode === 'disembark')
      frame = Math.min(
        7,
        Math.floor((Math.max(0, transition) / (mode === 'board' ? 350 : 280)) * 8),
      );
    const lift =
      mode === 'jump' && this.journey
        ? Math.sin(Math.PI * clamp((now - this.journey.start) / this.journey.duration, 0, 1)) *
          companionSpriteSize(this.zoom) *
          1.15
        : 0;
    const next = {
      coordinate: this.coordinate,
      mode,
      frame,
      facing: this.facing,
      venue: this.mode === 'inspect' ? this.venue : undefined,
      paused: this.paused,
      spriteSize: companionSpriteSize(this.zoom),
      lift,
      terrain: this.map.terrain ? this.terrainKind : undefined,
    };
    const last = this.lastFrame;
    if (
      last &&
      last.coordinate.latitude === next.coordinate.latitude &&
      last.coordinate.longitude === next.coordinate.longitude &&
      last.mode === next.mode &&
      last.frame === next.frame &&
      last.facing === next.facing &&
      last.venue === next.venue &&
      last.paused === next.paused &&
      last.spriteSize === next.spriteSize &&
      last.lift === next.lift &&
      last.terrain === next.terrain
    )
      return;
    this.lastFrame = next;
    this.draw(next);
  }
  private sampleTerrain(now: number) {
    const coordinate = this.coordinate;
    if (
      !coordinate ||
      this.paused ||
      !this.map.terrain ||
      this.terrainRequest ||
      now - this.terrainSampleAt < 120 ||
      !this.behavior.owns('map') ||
      this.behavior.getSnapshot().phase === 'navigating' ||
      (this.physical && !this.physical.released)
    )
      return;
    const request = {};
    this.terrainRequest = request;
    this.terrainSampleAt = now;
    const zoom = this.zoom;
    void this.map
      .terrain(coordinate, zoom)
      .then((sample) => {
        if (
          this.disposed ||
          this.paused ||
          !this.active ||
          !this.behavior.owns('map') ||
          !this.coordinate ||
          this.zoom !== zoom
        )
          return;
        // A slow network response can warm the tile cache but must not classify a
        // location Gaute has already left (or a different map after navigation).
        const pixels = 256 * 2 ** zoom;
        const dx =
          (Math.abs(((this.coordinate.longitude - coordinate.longitude + 540) % 360) - 180) / 360) *
          pixels;
        const dy =
          Math.abs(mercatorY(this.coordinate.latitude) - mercatorY(coordinate.latitude)) * pixels;
        if (Math.hypot(dx, dy) > 10 || (this.physical && !this.physical.released)) return;
        this.terrainKind = sample.kind;
        const metresPerPixel =
          (156543.034 * Math.cos((coordinate.latitude * Math.PI) / 180)) / 2 ** zoom;
        this.contact.update(sample, this.clock(), Math.max(2, metresPerPixel * 1.5));
        this.emit(this.clock());
      })
      .catch(() => {})
      .finally(() => {
        if (this.terrainRequest === request) this.terrainRequest = undefined;
      });
  }
  private travel(
    to: CompanionCoordinate,
    fromPixel: CompanionPixel,
    toPixel: CompanionPixel,
    venue?: CompanionVenue,
    duration?: number,
    inspectFacing?: 1 | -1,
    returnMode?: ReturnMode,
  ) {
    if (!this.coordinate) return;
    if (this.reduced) {
      this.coordinate = to;
      this.journey = undefined;
      this.venue = venue;
      this.mode = venue ? 'inspect' : 'idle';
      this.emit(this.clock());
      return;
    }
    let state = this.behavior.getSnapshot();
    if (state.phase !== 'ready' && state.phase !== 'moving') {
      if (!this.behavior.focus('map', venue?.id, venue || this.manualTarget ? 'focus' : 'recover'))
        return;
      state = this.behavior.getSnapshot();
    }
    if (state.phase !== 'ready' && state.phase !== 'moving') return;
    const mode = duration ? (returnMode ?? 'run') : 'walk';
    if (state.phase === 'ready') {
      const lease = this.behavior.beginMotion('map', mode, venue?.id);
      if (lease === undefined) return;
      this.motionLease = lease;
    } else {
      this.motionLease = state.token;
      this.behavior.updateMotion('map', state.token, mode, venue?.id);
    }
    const length = distance(fromPixel, toPixel);
    this.venue = undefined;
    this.facing = toPixel.x >= fromPixel.x ? 1 : -1;
    this.mode = duration ? (returnMode ?? 'run') : 'walk';
    const travelDuration = duration ?? clamp((length / 26) * 1000, 650, 12000);
    this.journey = {
      from: this.coordinate,
      to,
      start: this.clock(),
      duration: travelDuration,
      venue,
      inspectFacing: inspectFacing ?? this.facing,
      pixelsPerSecond: length / (travelDuration / 1000),
      motion: this.mode,
      returning: returnMode !== undefined,
    };
    if (this.reduced) {
      this.coordinate = to;
      this.journey = undefined;
      this.venue = venue;
      this.mode = venue ? 'inspect' : 'idle';
    }
    this.emit(this.clock());
  }
  private async plan(
    token: number,
    from: CompanionPixel,
    rect: CompanionRect,
    preferSelected = false,
  ) {
    if (!this.current(token) || !this.coordinate || this.paused) return;
    const request = this.behavior.getSnapshot().token;
    const selecting = preferSelected || this.selectedPending;
    const behavior = this.behavior.getSnapshot();
    if (!selecting && behavior.intent !== 'explore') {
      if (behavior.intent === 'recover') {
        const lease = this.behavior.beginMotion('map', 'idle');
        if (lease !== undefined) this.behavior.complete('map', lease);
        return;
      }
      const direction = from.x < (rect.left + rect.right) / 2 ? 1 : -1;
      const point = companionClamp(
        { x: from.x + direction * this.behavior.policy.strollDistance, y: from.y },
        rect,
      );
      const to = await this.unproject(point);
      if (this.current(token)) this.travel(to, from, point);
      return;
    }
    let venues = this.configuration.venues.filter(validCoordinate);
    if (selecting) {
      // Only the chosen bar needs a native-map projection on this urgent path.
      venues = venues.filter((venue) => venue.id === this.configuration.selected);
    } else {
      const center = await this.unproject({
        x: (rect.left + rect.right) / 2,
        y: (rect.top + rect.bottom) / 2,
      });
      if (!this.current(token) || this.behavior.getSnapshot().token !== request) return;
      venues = venues
        .sort(
          (a, b) =>
            Math.hypot(a.latitude - center.latitude, a.longitude - center.longitude) -
            Math.hypot(b.latitude - center.latitude, b.longitude - center.longitude),
        )
        .slice(0, 24);
    }
    const projected = await Promise.all(
      venues.map(async (venue) => ({ venue, point: await this.project(venue) })),
    );
    if (!this.current(token) || this.paused || this.behavior.getSnapshot().token !== request)
      return;
    const size = this.map.size();
    const visible = projected.flatMap(({ venue, point }) => {
      if (point.x < 12 || point.x > size.width - 12 || point.y < 12 || point.y > rect.bottom + 16)
        return [];
      const destination = companionInspectionPoint(
        point,
        rect,
        companionSpriteSize(this.zoom),
        venue.marker,
      );
      return destination ? [{ venue, point, destination }] : [];
    });
    const selected = selecting
      ? visible.find(({ venue }) => venue.id === this.configuration.selected)
      : undefined;
    if (this.selectedPending && !selected) {
      // Approach an edge bar as closely as the map allows. Never fake an
      // inspection from far away, or wander to another bar while waiting.
      const target = projected.find(({ venue }) => venue.id === this.configuration.selected);
      const approach = target && companionClamp(target.point, rect);
      if (approach && distance(from, approach) > 2) {
        const to = await this.unproject(approach);
        if (!this.current(token) || this.behavior.getSnapshot().token !== request) return;
        this.travel(
          to,
          from,
          approach,
          undefined,
          clamp((distance(from, approach) / 560) * 1000, 180, 750),
        );
        return;
      }
      this.mode = 'idle';
      this.holdUntil = this.clock() + 150;
      this.emit(this.clock());
      return;
    }
    const fresh = visible.filter(({ venue }) => !this.recent.includes(venue.id));
    const choices = (fresh.length ? fresh : visible).sort(
      (a, b) => distance(from, a.point) - distance(from, b.point),
    );
    const chosen = selected ?? choices[this.sequence++ % Math.min(choices.length || 1, 3)];
    const point = chosen
      ? chosen.destination
      : {
          x: rect.left + (rect.right - rect.left) * (0.5 + Math.sin(++this.sequence * 2.4) * 0.38),
          y: rect.top + (rect.bottom - rect.top) * (0.5 + Math.cos(this.sequence * 1.7) * 0.35),
        };
    const to = await this.unproject(point);
    if (!this.current(token) || this.paused || this.behavior.getSnapshot().token !== request)
      return;
    const liveVenue =
      chosen && this.configuration.venues.find((venue) => venue.id === chosen.venue.id);
    if (chosen && (!liveVenue || !sameVenuePosition(chosen.venue, liveVenue))) return;
    this.travel(
      to,
      from,
      point,
      liveVenue,
      selected ? clamp((distance(from, point) / 560) * 1000, 180, 750) : undefined,
      chosen && chosen.point.x < point.x ? -1 : 1,
    );
    if (
      liveVenue?.id === this.configuration.selected &&
      (this.journey || (this.reduced && this.venue?.id === liveVenue?.id))
    )
      this.selectedPending = false;
  }
}
