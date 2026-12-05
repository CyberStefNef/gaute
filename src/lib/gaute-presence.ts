import { TAB_ORDER, tabForPath, sheetForPath, type AppTab, type SheetRoute } from './navigation';
import type {
  CompanionFrame,
  CompanionPixel,
  CompanionRect,
  CompanionCoordinate,
} from './map-companion';
import { SurfaceRegistry, CompanionBehavior, livelyBehavior } from '@gaute/companion-engine';
import { GAUTE_ACCOUNT_DURATION } from './gaute-interactions';
import { DeferredAction } from './deferred-action';

export type GauteTab = AppTab;
export type GauteMapPose = { point: CompanionPixel; frame: CompanionFrame };
type Capture = () => GauteMapPose | undefined | Promise<GauteMapPose | undefined>;
/** Native presenters invoke this on UI, once per handoff, never in a JS press handler. */
export type GautePageCapture = (handoff: number) => CompanionPixel;
export type GauteFlight = {
  id: number;
  from: GauteTab;
  to: GauteTab;
  origin?: { point: CompanionPixel; frame?: CompanionFrame };
  readOrigin?: GautePageCapture;
};
export type GauteReaction = 'wave' | 'flip' | 'balance' | 'slide';
export type GauteInteraction = {
  id: number;
  kind: 'account' | 'filters' | 'route' | 'invite';
  origin?: CompanionPixel;
  readOrigin?: GautePageCapture;
  anchor?: CompanionPixel;
};
export type GautePresenceState = {
  tab: GauteTab;
  route: string;
  mapAttached: boolean;
  flight?: GauteFlight;
  interaction?: GauteInteraction;
  overlay?: SheetRoute;
  sheetHost?: SheetRoute;
  profileIcon?: CompanionRect;
  arrival?: GauteMapPose;
  reaction?: { id: number; mode: GauteReaction };
  paused: boolean;
  /** Gaute is talking in the page itself, so the roaming companion stays out of sight. */
  speaking: boolean;
  pageRevision: number;
};

/** Small external store: animation frames never update the app or its screens. */
export class GautePresence {
  private follow = new DeferredAction();
  private prefetch = new DeferredAction();
  private pendingRoute?: string;
  private state: GautePresenceState = {
    tab: 'map',
    route: '/explore',
    mapAttached: false,
    paused: false,
    speaking: false,
    pageRevision: 0,
  };
  private listeners = new Set<() => void>();
  private sequence = 0;
  private map?: { capture: Capture; react?: (mode: GauteReaction) => void };
  private arrivalRequest?: object;
  private prepared?: GauteMapPose;
  private mapCoordinate?: CompanionCoordinate;
  private prepareId = 0;
  private page?: GautePageCapture;
  accountIcon?: CompanionPixel;
  readonly tabs = new Map<GauteTab, CompanionRect>();
  setTabRect(tab: GauteTab, rect: CompanionRect) {
    const previous = this.tabs.get(tab);
    if (
      previous &&
      previous.left === rect.left &&
      previous.right === rect.right &&
      previous.top === rect.top &&
      previous.bottom === rect.bottom
    )
      return;
    this.tabs.set(tab, rect);
    this.pageChanged();
  }
  readonly world = new SurfaceRegistry();
  readonly behavior: CompanionBehavior;
  constructor(
    behavior = new CompanionBehavior({ owner: 'map', autoStart: false, policy: livelyBehavior }),
  ) {
    this.behavior = behavior;
    let previous = behavior.getSnapshot();
    behavior.subscribe(() => {
      const next = behavior.getSnapshot();
      if (
        previous.phase === 'navigating' &&
        next.phase !== 'navigating' &&
        this.state.flight?.id === previous.navigation
      )
        this.update({ flight: undefined, arrival: undefined });
      if (previous.phase === 'reacting' && next.phase !== 'reacting' && this.state.reaction)
        this.update({ reaction: undefined });
      if (
        previous.phase === 'navigating' &&
        next.phase !== 'navigating' &&
        this.state.interaction?.id === previous.navigation
      )
        this.update({ interaction: undefined });
      previous = next;
    });
  }
  getSnapshot = () => this.state;
  mapActive = () =>
    !!tabForPath(this.state.route) && this.state.tab === 'map' && !this.state.overlay;
  companionLayer = () => this.state.sheetHost ?? 'app';
  mapVisible = () => {
    // A requested sheet has no renderer until its layout and bitmap are ready.
    if (this.state.overlay && !this.state.sheetHost)
      return this.state.mapAttached && this.state.tab === 'map' && !this.state.flight;
    return this.mapActive() && !this.state.flight && !this.state.interaction;
  };
  mountSheet(layer: SheetRoute, interactionId?: number) {
    if (
      this.state.overlay !== layer ||
      this.state.interaction?.id !== interactionId ||
      this.state.sheetHost === layer
    )
      return;
    this.update({ sheetHost: layer });
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(next: Partial<GautePresenceState>) {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
  setRoute(route: string) {
    if (this.pendingRoute && route !== this.pendingRoute) this.cancelDeferred();
    if (route === this.state.route) return;
    const tab = tabForPath(route),
      sheet = sheetForPath(route);
    const enteringInteraction =
      (route === '/account' && this.state.interaction?.kind === 'account') ||
      (sheet && this.state.interaction?.kind === sheet);
    const flight = tab && this.state.flight?.to === tab ? this.state.flight : undefined;
    this.arrivalRequest = undefined;
    this.update({
      route,
      tab: tab ?? this.state.tab,
      flight,
      arrival: flight ? this.state.arrival : undefined,
      overlay: sheet,
      sheetHost: this.state.sheetHost === sheet ? sheet : undefined,
      profileIcon: route === '/account' ? this.state.profileIcon : undefined,
      interaction: enteringInteraction ? this.state.interaction : undefined,
    });
    if (!enteringInteraction && !flight) this.behavior.enter(tab ?? route);
  }
  attachPage(capture: GautePageCapture) {
    this.page = capture;
    return () => {
      if (this.page === capture) this.page = undefined;
    };
  }
  setProfileIcon(profileIcon: CompanionRect) {
    if (this.state.route !== '/account' && this.state.interaction?.kind !== 'account') return;
    const previous = this.state.profileIcon;
    if (
      previous &&
      Object.keys(profileIcon).every(
        (key) => previous[key as keyof CompanionRect] === profileIcon[key as keyof CompanionRect],
      )
    )
      return;
    this.update({ profileIcon });
  }
  private navigationOrigin() {
    return {
      tab: this.state.tab,
      route: this.state.route,
      onMap: this.mapVisible(),
      prepared: this.prepared,
      page: this.page,
      flying: !!this.state.flight,
      map: this.map,
    };
  }
  /** Capture references only. No subscriptions, measurements or UI reads on input. */
  stageNavigation(route: string) {
    const origin = this.navigationOrigin();
    const tab = tabForPath(route),
      sheet = sheetForPath(route);
    if (!tab && !sheet && route !== '/account') return () => {};
    return () => {
      if (this.pendingRoute === route) return;
      this.pendingRoute = route;
      this.follow.schedule(() => {
        this.pendingRoute = undefined;
        if (this.state.route !== origin.route && this.state.route !== route) return;
        if (!tab && this.state.interaction?.kind === (sheet ?? 'account')) return;
        if (!origin.prepared && origin.map === this.map) origin.prepared = this.prepared;
        if (tab) this.switchTab(tab, origin);
        else this.interactWith(sheet ?? 'account', origin);
      });
    };
  }
  requestPrepare() {
    this.prefetch.schedule(() => this.prepare());
  }
  cancelDeferred() {
    this.follow.clear();
    this.prefetch.clear();
    this.pendingRoute = undefined;
  }
  interactWith(
    kind: GauteInteraction['kind'],
    source?: ReturnType<GautePresence['navigationOrigin']>,
  ) {
    if (!source) this.prepare();
    const origin = source ?? this.navigationOrigin();
    const onMap = origin.onMap;
    const interaction: GauteInteraction = {
      id: ++this.sequence,
      kind,
      origin: onMap ? origin.prepared?.point : undefined,
      readOrigin: onMap ? undefined : origin.page,
      anchor: kind === 'account' ? this.accountIcon : undefined,
    };
    this.prepared = undefined;
    this.prepareId++;
    this.arrivalRequest = undefined;
    this.update({
      interaction,
      overlay: kind === 'account' ? undefined : kind,
      sheetHost: undefined,
      flight: undefined,
      arrival: undefined,
      reaction: undefined,
    });
    this.behavior.navigate(
      '/' + kind,
      interaction.id,
      kind === 'account' ? GAUTE_ACCOUNT_DURATION : null,
    );
  }
  finishInteraction(id: number) {
    if (this.state.interaction?.id !== id) return;
    this.update({ interaction: undefined });
    this.behavior.finishNavigation(id);
  }
  rememberMapFrame(frame: CompanionFrame) {
    this.mapCoordinate = frame.coordinate;
  }
  getMapCoordinate() {
    return this.mapCoordinate;
  }
  attachMap(capture: Capture, react?: (mode: GauteReaction) => void) {
    const owner = { capture, react };
    this.map = owner;
    this.arrivalRequest = undefined;
    this.update({ mapAttached: true });
    this.captureArrival();
    return () => {
      if (this.map !== owner) return;
      this.map = undefined;
      this.arrivalRequest = undefined;
      this.update({ mapAttached: false });
    };
  }
  prepare() {
    const owner = this.map,
      id = ++this.prepareId;
    if (!owner || !this.mapVisible()) return;
    // The deferred press-in prefetch may complete before the handoff consumes it.
    try {
      const value = owner.capture();
      if (value instanceof Promise) {
        void value
          .then((pose) => {
            if (id === this.prepareId && owner === this.map) this.prepared = pose;
          })
          .catch(() => {});
      } else this.prepared = value;
    } catch {
      /* A map still mounting simply uses the dock as its starting point. */
    }
  }
  switchTab(to: GauteTab, source?: ReturnType<GautePresence['navigationOrigin']>) {
    if (to === (source?.tab ?? this.state.tab)) return;
    if (!source) this.prepare();
    const origin = source ?? this.navigationOrigin();
    const flight: GauteFlight = {
      id: ++this.sequence,
      from: origin.tab,
      to,
      origin: origin.onMap ? origin.prepared : undefined,
      readOrigin: !origin.onMap && !origin.flying ? origin.page : undefined,
    };
    this.prepared = undefined;
    this.prepareId++;
    this.arrivalRequest = undefined;
    this.update({
      tab: to,
      flight,
      arrival: undefined,
      reaction: undefined,
      interaction: undefined,
      overlay: undefined,
      sheetHost: undefined,
    });
    this.behavior.navigate(to, flight.id, to === 'map' ? null : undefined);
    this.captureArrival();
  }
  captureArrival() {
    const flight = this.state.flight,
      owner = this.map;
    if (!flight || flight.to !== 'map' || this.state.arrival || !owner || this.arrivalRequest)
      return;
    const request = {};
    this.arrivalRequest = request;
    const apply = (arrival: GauteMapPose | undefined) => {
      if (arrival && this.state.flight?.id === flight.id && this.map === owner)
        this.update({ arrival });
      if (this.arrivalRequest === request) this.arrivalRequest = undefined;
    };
    try {
      const value = owner.capture();
      if (value instanceof Promise)
        void value.then(apply).catch(() => {
          if (this.arrivalRequest === request) this.arrivalRequest = undefined;
        });
      else apply(value);
    } catch {
      if (this.arrivalRequest === request) this.arrivalRequest = undefined;
    }
  }
  finishFlight(id: number, immediate = false) {
    if (
      this.state.flight?.id === id &&
      (immediate || this.state.flight.to !== 'map' || this.state.arrival)
    ) {
      this.update({ flight: undefined, arrival: undefined });
      this.behavior.finishNavigation(id);
    }
  }
  react(mode: GauteReaction) {
    if (
      this.state.paused ||
      !this.behavior.react(tabForPath(this.state.route) ? this.state.tab : this.state.route, mode)
    )
      return;
    if (this.mapVisible()) this.map?.react?.(mode);
    this.update({ reaction: { id: ++this.sequence, mode } });
  }
  togglePause() {
    this.setPaused(!this.state.paused);
  }
  setPaused(paused: boolean) {
    if (paused !== this.state.paused) {
      this.behavior.configure({ paused });
      this.update({ paused, reaction: undefined });
    }
  }
  setSpeaking(speaking: boolean) {
    if (speaking !== this.state.speaking) this.update({ speaking });
  }
  pageChanged() {
    this.update({ pageRevision: this.state.pageRevision + 1 });
  }
}

export function gauteTabPoint(
  tab: GauteTab,
  width: number,
  height: number,
  bottom: number,
  rect?: CompanionRect,
): CompanionPixel {
  if (rect) return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 + 4 };
  const barWidth = Math.min(width - 16, 748),
    // The price list is Explore's other view and shares its button.
    index = TAB_ORDER.indexOf(tab === 'list' ? 'map' : tab);
  return {
    x: (width - barWidth) / 2 + (barWidth * (index + 0.5)) / TAB_ORDER.length,
    y: height - bottom - 32,
  };
}

/** Runs in Reanimated's UI runtime as well as deterministic transition tests. */
export function gauteFlightPose(
  progress: number,
  origin: CompanionPixel,
  entrance: CompanionPixel,
  exit: CompanionPixel,
  destination: CompanionPixel,
) {
  'worklet';
  const p = Math.max(0, Math.min(1, progress));
  if (p < 0.42) {
    const t = p / 0.42;
    return {
      x: origin.x + (entrance.x - origin.x) * t,
      y: origin.y + (entrance.y - origin.y) * t - Math.sin(Math.PI * t) * 64,
      scale: 1 - t * 0.45,
      rotation: t * 24,
      opacity: 1,
    };
  }
  if (p < 0.5) {
    const t = (p - 0.42) / 0.08;
    return {
      x: entrance.x + (exit.x - entrance.x) * t,
      y: entrance.y + (exit.y - entrance.y) * t,
      scale: 0.55,
      rotation: 24,
      opacity: 0.65,
    };
  }
  const t = (p - 0.5) / 0.5;
  return {
    x: exit.x + (destination.x - exit.x) * t,
    y: exit.y + (destination.y - exit.y) * t - Math.sin(Math.PI * t) * 44,
    scale: 0.55 + t * 0.45,
    rotation: 24 * (1 - t),
    opacity: 1,
  };
}
