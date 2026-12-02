import type { ViewInstance } from 'react-native';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useImperativeHandle,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
  type Component,
  type ElementType,
} from 'react';
import { Platform } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedRef,
  useAnimatedReaction,
  measure,
  useFrameCallback,
  type SharedValue,
  type FrameInfo,
  type AnimatedRef,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { CompanionEngine } from './engine';
import type { CompanionBehavior } from './behavior';
import {
  armUserScroll,
  createScrollHandlers,
  isUserScroll,
  idleScrollGesture,
  stepScrollGesture,
  type ScrollActivity,
} from './scroll-activity';
import { useScrollInput } from './scroll-input';
import { launchThrow, stepThrow } from './physics';
import {
  scrollGestureAction,
  scrollRecoveryRegion,
  stepScrollRecovery,
  stepScrollLanding,
  scrollLandingSurface,
  type ScrollRescue,
} from './rescue';
import { usePointerDrag } from './pointer';
import { clampPoint, isOnTop } from './geometry';
import {
  cancelMotion,
  installMotion,
  motionPlatformRect,
  stepMotion,
  type MotionAnchor,
  type MotionPlatform,
  type MotionRuntime,
} from './motion-runtime';
import { rebaseScrollSurfaces, SurfaceRegistry } from './registry';
import { measureSurfaceBatch, type NativeSurfaceRef } from './measure';
import type {
  MeasuredSurface,
  Rect,
  Leg,
  ScrollExtent,
  ScrollSource,
  SurfaceSource,
} from './types';

const WorldContext = createContext<SurfaceRegistry | null>(null);
const ScopeContext = createContext<string | undefined>(undefined);
const ScrollContext = createContext<{
  offset: SharedValue<number>;
  activity: SharedValue<ScrollActivity>;
  readOffset: () => number;
} | null>(null);
let nextSurface = 0;
type NativeSurface = NativeSurfaceRef & {
  id: string;
  latest: { current: { label?: string; action?: () => void } };
  activity?: SharedValue<ScrollActivity>;
};
const nativeSurfaces = new WeakMap<SurfaceSource, NativeSurface>();
const readNativeSurfaceBatch = async (sources: readonly SurfaceSource[], signal?: AbortSignal) => {
  const descriptors = sources.map((source) => nativeSurfaces.get(source)!);
  const values = await measureSurfaceBatch(
    descriptors.map(({ ref, scroll, readOffset }) => ({
      ref,
      scroll,
      readOffset,
    })),
    signal,
  );
  return values.map((value, index): MeasuredSurface | undefined => {
    if (!value) return undefined;
    const { id, latest, scroll, activity, readOffset } = descriptors[index];
    return {
      id,
      ...latest.current,
      rect: value.rect,
      scroll: scroll
        ? { offset: scroll, baseline: value.baseline, activity, readOffset }
        : undefined,
    };
  });
};
function pressSuppressionDeadline() {
  'worklet';
  return Date.now() + 600;
}
export function CompanionWorldProvider({
  registry,
  children,
}: {
  registry: SurfaceRegistry;
  children: ReactNode;
}) {
  return <WorldContext.Provider value={registry}>{children}</WorldContext.Provider>;
}
export function CompanionSurfaceScope({ scope, children }: { scope: string; children: ReactNode }) {
  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>;
}
export function CompanionScrollProvider({
  offset,
  activity,
  readOffset,
  extent,
  children,
}: {
  offset: SharedValue<number>;
  activity: SharedValue<ScrollActivity>;
  readOffset: () => number;
  /** Lets the host tell whether content lies under the actor. */
  extent?: ScrollExtent;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ offset, activity, readOffset, extent }),
    [offset, activity, readOffset, extent],
  );
  const registry = useContext(WorldContext);
  const scope = useContext(ScopeContext);
  useEffect(() => {
    if (scope !== undefined) return registry?.registerScroll(scope, value);
  }, [registry, scope, value]);
  return <ScrollContext.Provider value={value}>{children}</ScrollContext.Provider>;
}
export function useCompanionScroll<T extends Component | ViewInstance | ElementType>(
  owner: string,
  ref: AnimatedRef<T> | null,
  /** Empty space the scroll view reserves after its content, such as bottom padding. */
  { inset = 0 }: { inset?: number } = {},
) {
  const offset = useSharedValue(0);
  // Event offsets for the content extent. Android's `offset` belongs to native
  // surface geometry and only changes when measured, so it is kept separate.
  const position = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => contentHeight.set(height),
    [contentHeight],
  );
  const viewport = useCallback(() => {
    'worklet';
    return ref ? measure(ref) : null;
  }, [ref]);
  const extent = useMemo<ScrollExtent>(
    () => ({ offset: position, height: contentHeight, inset, viewport }),
    [position, contentHeight, inset, viewport],
  );
  const contentRef = useAnimatedRef<ViewInstance>();
  const contentReady = useSharedValue(false);
  const nativeGeometry = Platform.OS === 'android';
  useEffect(() => {
    if (Platform.OS !== 'android' || !ref) return;
    return ref.observe(() => {
      const node = ref.current as {
        getInnerViewRef?: () => ViewInstance | null;
        getScrollResponder?: () => { getInnerViewRef?: () => ViewInstance | null } | null;
      } | null;
      const content =
        node?.getInnerViewRef?.() ?? node?.getScrollResponder?.()?.getInnerViewRef?.();
      if (content) {
        contentRef(content);
        contentReady.set(true);
      }
      return () => contentReady.set(false);
    });
  }, [ref, contentRef, contentReady]);
  const readOffset = useCallback(() => {
    'worklet';
    if (nativeGeometry && ref && contentReady.value) {
      const viewport = measure(ref);
      const content = measure(contentRef);
      if (viewport && content) offset.set(viewport.pageY - content.pageY);
    }
    return offset.value;
  }, [nativeGeometry, ref, contentRef, contentReady, offset]);
  const activity = useSharedValue<ScrollActivity>({ owner, until: 0 });
  useScrollInput(activity, owner);
  useAnimatedReaction(
    () => offset.value,
    (current, previous) => {
      if (previous !== null && current !== previous && isUserScroll(activity.value, owner))
        activity.set(armUserScroll(owner));
    },
    [owner],
  );
  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      offset.set(event.contentOffset.y);
      position.set(event.contentOffset.y);
      if (isUserScroll(activity.value, owner)) activity.set(armUserScroll(owner));
    },
    onBeginDrag: () => {
      activity.set(armUserScroll(owner));
    },
    onMomentumBegin: () => {
      activity.set(armUserScroll(owner));
    },
  });
  const handlers = useMemo(
    // Android offsets belong to UI geometry. A delayed JS event
    // must never rewind a newer offset used by native surface measurements.
    () => createScrollHandlers(owner, offset, activity, Date.now, Platform.OS !== 'android'),
    [owner, offset, activity],
  );
  const recordOffset = useCallback(
    (y: number) => {
      position.set(y);
      handlers.recordOffset(y);
    },
    [position, handlers],
  );
  const onNativeScroll = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number } } }) =>
      recordOffset(event.nativeEvent.contentOffset.y),
    [recordOffset],
  );
  return {
    offset,
    activity,
    readOffset,
    extent,
    onContentSizeChange,
    onScroll: Platform.OS === 'android' ? onNativeScroll : onScroll,
    begin: handlers.begin,
    recordOffset,
  };
}

/** Register common components once; every instance becomes part of the world. */
export function useCompanionSurface({
  label,
  action,
  scope: explicitScope,
  forwardedRef,
}: { label?: string; action?: () => void; scope?: string; forwardedRef?: Ref<ViewInstance> } = {}) {
  const registry = useContext(WorldContext),
    scope = useContext(ScopeContext),
    scrollContext = useContext(ScrollContext);
  const scroll = scrollContext?.offset ?? null,
    activity = scrollContext?.activity;
  const ref = useAnimatedRef<ViewInstance>();
  const [id] = useState(() => `native-${++nextSurface}`);
  const latest = useRef({ label, action });
  useEffect(() => {
    latest.current = { label, action };
  }, [label, action]);
  useEffect(() => {
    const scene = explicitScope ?? scope;
    if (!registry || scene === undefined) return;
    const source: SurfaceSource = {
      scope: () => scene,
      batch: readNativeSurfaceBatch,
      measure: async () => (await readNativeSurfaceBatch([source]))[0],
    };
    nativeSurfaces.set(source, {
      id,
      ref,
      latest,
      scroll,
      activity,
      readOffset: scrollContext?.readOffset,
    });
    // Keep the descriptor until any in-flight batch releases its source. The
    // weak key is collected after unregistering and pending reads finish.
    return registry.register(source);
  }, [registry, scope, explicitScope, scroll, activity, scrollContext?.readOffset, id, ref]);
  useImperativeHandle(forwardedRef, () => ref.current!);
  return ref;
}
export function useCompanionWorldInvalidation() {
  return useContext(WorldContext)?.invalidate;
}

export type CompanionMotion = {
  id: number;
  mode: Leg['mode'];
  facing: 1 | -1;
  surface?: MeasuredSurface;
  revision: string | number;
};

/** The planner runs only at leg boundaries. Transforms/scroll attachment run on UI. */
export function useCompanionMotion({
  x,
  y,
  bounds,
  enabled,
  interactive,
  readSurfaces,
  revision,
  onRelease,
  behavior,
  owner,
  scrollSource,
}: {
  x: SharedValue<number>;
  y: SharedValue<number>;
  bounds: Rect;
  enabled: boolean;
  interactive: boolean;
  readSurfaces: () => Promise<MeasuredSurface[]>;
  revision: string | number;
  onRelease?: () => void;
  behavior: CompanionBehavior;
  owner: string;
  scrollSource?: ScrollSource;
}) {
  const [engine] = useState(() => new CompanionEngine());
  const [motion, setMotion] = useState<CompanionMotion>();
  const state = useSyncExternalStore(
    behavior.subscribe,
    behavior.getSnapshot,
    behavior.getSnapshot,
  );
  const owned = state.owner === owner;
  const dragging = owned && state.phase === 'dragging';
  const throwing = owned && state.phase === 'throwing';
  const rescue: ScrollRescue | undefined =
    owned &&
    (state.phase === 'scrolling' || state.phase === 'landing') &&
    (state.mode === 'rocket' || state.mode === 'parachute')
      ? state.mode
      : undefined;
  const behaviorToken = state.token;
  // These callbacks all run on JS. A shared-value write could still be queued
  // on UI when a delayed drag release runs immediately after its start.
  const controlToken = useRef(-1);
  const sequence = useRef(0);
  const motionRuntime = useSharedValue<MotionRuntime>({ generation: 0 });
  const motionPlatforms = useSharedValue<MotionPlatform[]>([]);
  const completions = useRef(new Map<number, () => void>());
  const finishNativeLeg = useCallback((id: number) => {
    const complete = completions.current.get(id);
    completions.current.delete(id);
    complete?.();
  }, []);
  const scrollOffset = scrollSource?.offset as SharedValue<number> | undefined;
  const scrollActivity = scrollSource?.activity as SharedValue<ScrollActivity> | undefined;
  const readScrollOffset = scrollSource?.readOffset;
  // Public compatibility values: native x/y now always represent visible feet.
  // Jump lift and content attachment are sampled together inside stepMotion.
  const lift = useSharedValue(0);
  const scrollShift = useSharedValue(0);
  const readMotion = useCallback(
    () =>
      new Promise<{ point: { x: number; y: number }; offset: number; runtime: MotionRuntime }>(
        (resolve) => {
          scheduleOnUI(() => {
            'worklet';
            const offset = readScrollOffset?.() ?? scrollOffset?.value ?? 0;
            scheduleOnRN(resolve, {
              point: { x: x.value, y: y.value },
              offset,
              runtime: motionRuntime.value,
            });
          });
        },
      ),
    [readScrollOffset, scrollOffset, x, y, motionRuntime],
  );
  const startX = useSharedValue(0),
    startY = useSharedValue(0),
    held = useSharedValue(false);
  const throwActive = useSharedValue(false),
    velocityX = useSharedValue(0),
    velocityY = useSharedValue(0);
  const rescueActive = useSharedValue(false),
    rescueAge = useSharedValue(0);
  const rescueX = useSharedValue(0),
    rescueY = useSharedValue(bounds.bottom);
  const flightRegion = useSharedValue(bounds);
  const flightVelocity = useSharedValue({ vx: 0, vy: 0 });
  const flightTilt = useDerivedValue(() =>
    rescueActive.value ? Math.max(-9, Math.min(9, flightVelocity.value.vx * 0.25)) : 0,
  );
  const suppressPressUntil = useSharedValue(0);
  const lastScroll = useSharedValue(0),
    lastVisibleY = useSharedValue(bounds.bottom);
  const scrollGesture = useSharedValue({ ...idleScrollGesture });
  const descentRequested = useSharedValue(-1);
  const observedOwner = useSharedValue('');
  const rescueDirection = useSharedValue(1),
    scrollQuiet = useSharedValue(0),
    scrollEpoch = useSharedValue(0);
  const reversalDistance = useSharedValue(0);
  const landingRequested = useSharedValue(false),
    landing = useSharedValue(false),
    landingBaseline = useSharedValue(0),
    landingFollowsScroll = useSharedValue(false);
  const landingAge = useSharedValue(0);
  const finishRescue = useCallback(() => {
    behavior.settled(owner, controlToken.current);
    setMotion((previous) =>
      previous ? { ...previous, mode: 'idle', surface: undefined } : previous,
    );
  }, [behavior, owner, controlToken]);
  const beginRescue = useCallback(
    (mode: ScrollRescue) => {
      const token = behavior.scroll(owner, mode);
      if (token === undefined) {
        rescueActive.set(false);
        return;
      }
      controlToken.current = token;
    },
    [behavior, owner, controlToken, rescueActive],
  );
  const beginDrag = useCallback(() => {
    const token = behavior.drag(owner);
    if (token !== undefined) controlToken.current = token;
  }, [behavior, owner, controlToken]);
  const beginDescent = useCallback(() => {
    behavior.focus(owner, undefined, 'descend');
  }, [behavior, owner]);
  const startRescue = useCallback(
    (mode: ScrollRescue, point: { x: number; y: number }) => {
      'worklet';
      cancelAnimation(x);
      cancelAnimation(y);
      x.set(point.x);
      y.set(point.y);
      motionRuntime.set(cancelMotion(motionRuntime.value));
      rescueAge.set(0);
      flightRegion.set(scrollRecoveryRegion(point, bounds));
      flightVelocity.set({ vx: 0, vy: mode === 'parachute' ? 18 : -35 });
      scrollEpoch.set(scrollEpoch.value + 1);
      rescueDirection.set(mode === 'rocket' ? -1 : 1);
      reversalDistance.set(0);
      scrollQuiet.set(0);
      landingRequested.set(false);
      landing.set(false);
      rescueActive.set(true);
      scheduleOnRN(beginRescue, mode);
    },
    [
      x,
      y,
      motionRuntime,
      rescueAge,
      flightRegion,
      flightVelocity,
      bounds,
      scrollEpoch,
      rescueDirection,
      reversalDistance,
      scrollQuiet,
      landingRequested,
      landing,
      rescueActive,
      beginRescue,
    ],
  );
  const landRescue = useCallback(
    (mode: ScrollRescue) => {
      const epoch = scrollEpoch.get();
      void readSurfaces()
        .catch(() => [])
        .then((measured) => {
          const platforms = measured.map((surface) => ({
            id: surface.id,
            rect: surface.rect,
            baseline: surface.scroll?.baseline,
          }));
          const notifyLanding = () => behavior.land(owner, controlToken.current);
          scheduleOnUI(() => {
            'worklet';
            if (!rescueActive.value || scrollEpoch.value !== epoch) return;
            const offset = readScrollOffset?.() ?? scrollOffset?.value ?? 0;
            const surfaces = platforms.map((platform) => ({
              ...platform,
              rect: motionPlatformRect(platform, offset),
            }));
            const target = scrollLandingSurface({ x: x.value, y: y.value }, bounds, surfaces, mode);
            const point = clampPoint(
              target
                ? {
                    x: Math.max(target.rect.left + 18, Math.min(target.rect.right - 18, x.value)),
                    y: target.rect.top,
                  }
                : { x: x.value, y: bounds.bottom },
              bounds,
            );
            motionPlatforms.set(platforms);
            rescueX.set(point.x);
            rescueY.set(point.y);
            landingAge.set(0);
            landingBaseline.set(offset);
            landingFollowsScroll.set(target?.baseline !== undefined);
            landing.set(true);
            scheduleOnRN(notifyLanding);
          });
        });
    },
    [
      readSurfaces,
      scrollEpoch,
      rescueActive,
      x,
      y,
      bounds,
      rescueX,
      rescueY,
      landingBaseline,
      landingFollowsScroll,
      landing,
      landingAge,
      behavior,
      owner,
      controlToken,
      readScrollOffset,
      scrollOffset,
      motionPlatforms,
    ],
  );
  const finishThrow = useCallback(
    (settled: boolean) => {
      behavior.settled(owner, controlToken.current);
      if (settled) onRelease?.();
    },
    [onRelease, behavior, owner, controlToken],
  );
  const finishNativeRecovery = useCallback(() => {
    behavior.focus(owner, undefined, 'recover');
  }, [behavior, owner]);
  const allowed = useSharedValue(enabled);
  // A new function unregisters/re-registers the UI clock in Reanimated. Keep
  // it stable across pose and catalogue rerenders, while refreshing its inputs.
  const physicsStep = useCallback(
    (frame: FrameInfo) => {
      'worklet';
      if (!allowed.value && rescueActive.value) {
        rescueActive.set(false);
        scheduleOnRN(finishRescue);
      }
      const dt = Math.max(1, Math.min(40, frame.timeSincePreviousFrame ?? 16));
      const scroll = readScrollOffset?.() ?? scrollOffset?.value ?? lastScroll.value;
      // Changing pages is not a scroll. Platform attachment no longer changes
      // this clock: it lives in the same native runtime as the position.
      const changedOwner = observedOwner.value !== owner;
      if (changedOwner) {
        observedOwner.set(owner);
        lastVisibleY.set(
          Math.max(bounds.top, Math.min(bounds.bottom, y.value + lift.value - scrollShift.value)),
        );
      }
      const delta = changedOwner ? 0 : scroll - lastScroll.value;
      const userScrolling = isUserScroll(scrollActivity?.value, owner);
      const gestureIntent = stepScrollGesture(
        changedOwner
          ? { ...idleScrollGesture, generation: scrollGesture.value.generation + 1 }
          : scrollGesture.value,
        delta,
        dt,
        userScrolling,
      );
      scrollGesture.set(gestureIntent);
      lastScroll.set(scroll);
      if (
        allowed.value &&
        !held.value &&
        !throwActive.value &&
        !rescueActive.value &&
        scrollOffset &&
        userScrolling
      ) {
        const foot = y.value + lift.value - scrollShift.value;
        const mode = scrollGestureAction(gestureIntent);
        if (mode === 'descend') {
          if (descentRequested.value !== gestureIntent.generation) {
            descentRequested.set(gestureIntent.generation);
            scheduleOnRN(beginDescent);
          }
          lastVisibleY.set(Math.max(bounds.top, Math.min(bounds.bottom, foot)));
        } else if (mode) {
          // Detach at the last displayed position, before the fast scroll carries
          // the supporting platform away. No teleport to a viewport edge.
          startRescue(mode, clampPoint({ x: x.value, y: lastVisibleY.value }, bounds));
        } else lastVisibleY.set(Math.max(bounds.top, Math.min(bounds.bottom, foot)));
      }
      if (rescueActive.value) {
        rescueAge.set(rescueAge.value + dt);
        if (userScrolling && Math.abs(delta) > 1) {
          scrollQuiet.set(0);
          scrollEpoch.set(scrollEpoch.value + 1);
          landingRequested.set(false);
          if (landing.value)
            scheduleOnRN(beginRescue, rescueDirection.value < 0 ? 'rocket' : 'parachute');
          landing.set(false);
          const opposite = delta * rescueDirection.value < 0;
          reversalDistance.set(opposite ? reversalDistance.value + Math.abs(delta) : 0);
          // Small touch corrections and decaying inertia must not alternate poses.
          if (
            opposite &&
            reversalDistance.value >= 160 &&
            Math.abs(gestureIntent.velocity) > 1100
          ) {
            rescueDirection.set(-rescueDirection.value);
            reversalDistance.set(0);
            scheduleOnRN(beginRescue, rescueDirection.value < 0 ? 'rocket' : 'parachute');
          }
        } else scrollQuiet.set(scrollQuiet.value + dt);
        if (!landing.value) {
          const point = stepScrollRecovery(
            { x: x.value, y: y.value, ...flightVelocity.value },
            flightRegion.value,
            bounds,
            rescueAge.value,
            dt,
            rescueDirection.value < 0 ? 'rocket' : 'parachute',
          );
          x.set(point.x);
          y.set(point.y);
          flightVelocity.set({ vx: point.vx, vy: point.vy });
          if (scrollQuiet.value > 200 && rescueAge.value > 350 && !landingRequested.value) {
            landingRequested.set(true);
            scheduleOnRN(landRescue, rescueDirection.value < 0 ? 'rocket' : 'parachute');
          }
        } else {
          const targetY = Math.max(
            bounds.top,
            Math.min(
              bounds.bottom,
              rescueY.value - (landingFollowsScroll.value ? scroll - landingBaseline.value : 0),
            ),
          );
          landingAge.set(landingAge.value + dt);
          const point = stepScrollLanding(
            { x: x.value, y: y.value, ...flightVelocity.value },
            { x: rescueX.value, y: targetY },
            dt,
          );
          x.set(point.x);
          y.set(point.y);
          flightVelocity.set({ vx: point.vx, vy: point.vy });
          if (
            landingAge.value > 500 &&
            Math.hypot(point.x - rescueX.value, point.y - targetY) < 1 &&
            Math.hypot(point.vx, point.vy) < 5
          ) {
            x.set(rescueX.value);
            y.set(targetY);
            motionRuntime.set({
              generation: motionRuntime.value.generation + 1,
              support: {
                point: { x: rescueX.value, y: targetY },
                baseline: landingFollowsScroll.value ? scroll : undefined,
              },
            });
            rescueActive.set(false);
            scheduleOnRN(finishRescue);
          }
        }
        return;
      }
      if (!throwActive.value) {
        if (!allowed.value || held.value) return;
        const sample = stepMotion(
          motionRuntime.value,
          { x: x.value, y: y.value },
          scroll,
          dt,
          bounds,
          motionPlatforms.value,
        );
        motionRuntime.set(sample.runtime);
        x.set(sample.point.x);
        y.set(sample.point.y);
        lastVisibleY.set(sample.point.y);
        if (sample.completed !== undefined) scheduleOnRN(finishNativeLeg, sample.completed);
        if (sample.recovered) scheduleOnRN(finishNativeRecovery);
        return;
      }
      if (!allowed.value) {
        throwActive.set(false);
        scheduleOnRN(finishThrow, false);
        return;
      }
      const surfaces = motionPlatforms.value.map((platform) =>
        motionPlatformRect(platform, scroll),
      );
      const body = stepThrow(
        { x: x.value, y: y.value, vx: velocityX.value, vy: velocityY.value, settled: false },
        bounds,
        surfaces,
        frame.timeSincePreviousFrame ?? 16,
      );
      x.set(body.x);
      y.set(body.y);
      velocityX.set(body.vx);
      velocityY.set(body.vy);
      if (body.settled) {
        const index = surfaces.findIndex((rect) => isOnTop(body, rect, 1));
        motionRuntime.set({
          generation: motionRuntime.value.generation + 1,
          support:
            index < 0
              ? undefined
              : {
                  point: { x: body.x, y: body.y },
                  baseline:
                    motionPlatforms.value[index].baseline === undefined ? undefined : scroll,
                },
        });
        throwActive.set(false);
        scheduleOnRN(finishThrow, true);
      }
    },
    [
      allowed,
      rescueActive,
      finishRescue,
      readScrollOffset,
      scrollOffset,
      lastScroll,
      observedOwner,
      owner,
      lastVisibleY,
      bounds,
      y,
      lift,
      scrollShift,
      scrollActivity,
      scrollGesture,
      held,
      throwActive,
      descentRequested,
      beginDescent,
      startRescue,
      x,
      rescueAge,
      scrollQuiet,
      scrollEpoch,
      landingRequested,
      landing,
      beginRescue,
      rescueDirection,
      reversalDistance,
      flightVelocity,
      flightRegion,
      landRescue,
      rescueY,
      landingFollowsScroll,
      landingBaseline,
      landingAge,
      rescueX,
      motionRuntime,
      motionPlatforms,
      finishNativeLeg,
      finishNativeRecovery,
      finishThrow,
      velocityX,
      velocityY,
    ],
  );
  const physicsFrame = useFrameCallback(physicsStep, false);
  useEffect(() => {
    scheduleOnUI(() => {
      'worklet';
      allowed.set(enabled && owned);
      if (!enabled || !owned) {
        motionRuntime.set(cancelMotion(motionRuntime.value));
        throwActive.set(false);
        rescueActive.set(false);
        held.set(false);
      }
    });
  }, [allowed, enabled, owned, throwActive, rescueActive, held, motionRuntime]);
  useEffect(() => {
    physicsFrame.setActive(throwing || !!rescue || (enabled && owned));
    return () => physicsFrame.setActive(false);
  }, [physicsFrame, throwing, rescue, enabled, owned]);
  useEffect(() => {
    scheduleOnUI(() => {
      'worklet';
      lastScroll.set(readScrollOffset?.() ?? scrollOffset?.value ?? 0);
      lastVisibleY.set(Math.max(bounds.top, Math.min(bounds.bottom, y.value)));
    });
  }, [
    enabled,
    scrollOffset,
    readScrollOffset,
    lastScroll,
    lastVisibleY,
    bounds.top,
    bounds.bottom,
    y,
    lift,
    scrollShift,
  ]);
  useEffect(() => {
    if (!throwing) return;
    let alive = true;
    void readSurfaces()
      .then((surfaces) => {
        if (!alive) return;
        motionPlatforms.set(
          surfaces.map((surface) => ({
            id: surface.id,
            rect: surface.rect,
            baseline: surface.scroll?.baseline,
          })),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [throwing, revision, readSurfaces, motionPlatforms]);
  const finishDrag = useCallback(() => {
    behavior.release(owner, controlToken.current);
  }, [behavior, owner, controlToken]);
  const pointerCallbacks = useMemo(
    () => ({
      begin: (point: { x: number; y: number }) => {
        if (rescueActive.get()) {
          rescueActive.set(false);
          finishRescue();
        }
        if (throwActive.get()) {
          throwActive.set(false);
          finishThrow(false);
        }
        startX.set(x.get() - point.x);
        startY.set(y.get() + lift.get() - scrollShift.get() - point.y);
      },
      activate: () => {
        held.set(true);
        suppressPressUntil.set(pressSuppressionDeadline());
        cancelAnimation(x);
        cancelAnimation(y);
        y.set(y.get() + lift.get() - scrollShift.get());
        motionRuntime.set(cancelMotion(motionRuntime.get()));
        beginDrag();
      },
      move: (point: { x: number; y: number }) => {
        const position = clampPoint(
          { x: startX.get() + point.x, y: startY.get() + point.y },
          bounds,
        );
        x.set(position.x);
        y.set(position.y);
      },
      release: (point: { x: number; y: number }, velocity: { x: number; y: number }) => {
        held.set(false);
        suppressPressUntil.set(pressSuppressionDeadline());
        const position = clampPoint(
          { x: startX.get() + point.x, y: startY.get() + point.y },
          bounds,
        );
        const body = launchThrow(position, velocity, bounds);
        x.set(body.x);
        y.set(body.y);
        velocityX.set(body.vx);
        velocityY.set(body.vy);
        throwActive.set(true);
        finishDrag();
      },
    }),
    [
      x,
      y,
      bounds,
      lift,
      scrollShift,
      motionRuntime,
      startX,
      startY,
      throwActive,
      velocityX,
      velocityY,
      finishDrag,
      rescueActive,
      held,
      suppressPressUntil,
      finishRescue,
      finishThrow,
      beginDrag,
    ],
  );
  const actorRef = usePointerDrag(interactive, pointerCallbacks);
  /* oxlint-disable react/refs -- Gesture builder registers these callbacks; it does not invoke them during render. */
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(interactive && Platform.OS !== 'web')
        .minDistance(6)
        .onBegin((event) => {
          if (rescueActive.value) {
            rescueActive.set(false);
            scheduleOnRN(finishRescue);
          }
          if (throwActive.value) {
            throwActive.set(false);
            scheduleOnRN(finishThrow, false);
          }
          startX.set(x.value - event.absoluteX);
          startY.set(y.value + lift.value - scrollShift.value - event.absoluteY);
        })
        .onStart(() => {
          cancelAnimation(x);
          cancelAnimation(y);
          y.set(y.value + lift.value - scrollShift.value);
          motionRuntime.set(cancelMotion(motionRuntime.value));
          held.set(true);
          scheduleOnRN(beginDrag);
        })
        .onUpdate((event) => {
          const point = clampPoint(
            { x: startX.value + event.absoluteX, y: startY.value + event.absoluteY },
            bounds,
          );
          x.set(point.x);
          y.set(point.y);
        })
        .onFinalize((event, success) => {
          if (!held.value) return;
          if (success) {
            const point = clampPoint(
              { x: startX.value + event.absoluteX, y: startY.value + event.absoluteY },
              bounds,
            );
            x.set(point.x);
            y.set(point.y);
          }
          held.set(false);
          suppressPressUntil.set(pressSuppressionDeadline());
          const body = launchThrow(
            { x: x.value, y: y.value },
            { x: success ? event.velocityX : 0, y: success ? event.velocityY : 0 },
            bounds,
          );
          velocityX.set(body.vx);
          velocityY.set(body.vy);
          throwActive.set(true);
          scheduleOnRN(finishDrag);
        }),
    [
      interactive,
      x,
      y,
      bounds,
      startX,
      startY,
      held,
      lift,
      motionRuntime,
      scrollShift,
      finishDrag,
      throwActive,
      velocityX,
      velocityY,
      rescueActive,
      finishRescue,
      finishThrow,
      beginDrag,
      suppressPressUntil,
    ],
  );

  /* oxlint-enable react/refs */
  useEffect(() => {
    if (!enabled || !owned || dragging || throwing || rescue) return;
    const callbacks = completions.current;
    let alive = true;
    const pending = new Set<number>();
    let timer: ReturnType<typeof setTimeout>;
    const execute = (
      plan: NonNullable<ReturnType<CompanionEngine['plan']>>,
      surfaces: MeasuredSurface[],
      generation: number,
      from: MotionAnchor,
    ) => {
      if (!alive || !behavior.owns(owner) || behavior.getSnapshot().token !== behaviorToken) return;
      const { leg, token } = plan;
      const surface = surfaces.find((item) => item.id === leg.surfaceId);
      const to: MotionAnchor = { point: leg.to, baseline: surface?.scroll?.baseline };
      const id = ++sequence.current;
      behavior.updateMotion(owner, behaviorToken, leg.mode, surface?.id);
      setMotion({ id, mode: leg.mode, facing: leg.facing, surface, revision });
      pending.add(id);
      callbacks.set(id, () => {
        pending.delete(id);
        if (!alive || !behavior.owns(owner) || behavior.getSnapshot().token !== behaviorToken)
          return;
        const next = engine.advance(token);
        if (next) execute(next, surfaces, generation, { ...to, point: next.leg.from });
        else {
          setMotion({
            id: ++sequence.current,
            mode: 'idle',
            facing: leg.facing,
            surface,
            revision,
          });
          behavior.complete(owner, behaviorToken, surface?.label ? surface.id : undefined);
        }
      });
      const command = { id, generation, leg, from, to };
      const rejected = () => {
        callbacks.delete(id);
        pending.delete(id);
        if (alive) behavior.cancel(owner, behaviorToken);
      };
      scheduleOnUI(() => {
        'worklet';
        if (!allowed.value || held.value || throwActive.value || rescueActive.value) {
          scheduleOnRN(rejected);
          return;
        }
        const installed = installMotion(motionRuntime.value, command);
        if (installed === motionRuntime.value) scheduleOnRN(rejected);
        else motionRuntime.set(installed);
      });
    };
    const step = async () => {
      const measured = await readSurfaces().catch(() => []);
      if (!alive || !behavior.owns(owner) || behavior.getSnapshot().token !== behaviorToken) return;
      const snapshot = await readMotion();
      if (!alive || !behavior.owns(owner) || behavior.getSnapshot().token !== behaviorToken) return;
      // Pose and surface rebasing use one native snapshot. A delayed JS plan
      // retains content anchors until UI accepts and samples it.
      const surfaces = rebaseScrollSurfaces(
        measured,
        scrollOffset ? new Map([[scrollOffset, snapshot.offset]]) : undefined,
      );
      const platforms = surfaces.map((surface) => ({
        id: surface.id,
        rect: surface.rect,
        baseline: surface.scroll?.baseline,
      }));
      scheduleOnUI(() => {
        'worklet';
        if (motionRuntime.value.generation === snapshot.runtime.generation)
          motionPlatforms.set(platforms);
      });
      const current = clampPoint(snapshot.point, bounds);
      const command = behavior.getSnapshot();
      const plan = engine.plan(current, bounds, surfaces, {
        intent: command.phase === 'ready' ? command.intent : 'rest',
        target: command.intent === 'focus' ? command.target : undefined,
        strollDistance: behavior.policy.strollDistance,
      });
      if (!plan) return;
      const surface = surfaces.find((item) => item.id === plan.surface?.id);
      if (command.phase !== 'ready') {
        if (plan.leg.mode === 'fall') behavior.focus(owner, undefined, 'recover');
        else {
          setMotion({
            id: ++sequence.current,
            mode: 'idle',
            facing: plan.leg.facing,
            surface,
            revision,
          });
          // An inspection updates support without a React-driven attachment
          // handoff or writing an older viewport position back into native UI.
          const baseline = surface?.scroll?.baseline;
          const support = surface
            ? { point: { x: current.x, y: surface.rect.top }, baseline }
            : undefined;
          scheduleOnUI(() => {
            'worklet';
            const runtime = motionRuntime.value;
            if (
              runtime.generation !== snapshot.runtime.generation ||
              runtime.playback ||
              runtime.falling
            )
              return;
            motionRuntime.set({ ...runtime, support });
          });
        }
        return;
      }
      if (behavior.beginMotion(owner, plan.leg.mode, plan.surface?.id) === undefined) return;
      execute(plan, surfaces, snapshot.runtime.generation, {
        point: plan.leg.from,
        baseline: snapshot.runtime.support?.baseline === undefined ? undefined : snapshot.offset,
      });
    };
    timer = setTimeout(() => {
      void step();
    }, 40);
    return () => {
      alive = false;
      clearTimeout(timer);
      for (const id of pending) callbacks.delete(id);
      engine.cancel();
      behavior.cancel(owner, behaviorToken);
      scheduleOnUI(() => {
        'worklet';
        if (rescueActive.value || held.value || throwActive.value) return;
        const runtime = motionRuntime.value;
        // Invalidate pending commands atomically. Native x/y are already the
        // displayed feet, so cancellation never subtracts a scroll shift.
        motionRuntime.set({
          ...cancelMotion(runtime),
          support: runtime.support,
          falling: runtime.falling,
        });
      });
    };
  }, [
    engine,
    enabled,
    owned,
    dragging,
    throwing,
    rescue,
    bounds,
    readSurfaces,
    readMotion,
    revision,
    motionRuntime,
    motionPlatforms,
    scrollOffset,
    allowed,
    held,
    throwActive,
    rescueActive,
    behavior,
    owner,
    behaviorToken,
  ]);
  // Pressable retains the pointer-down closure until its hold timer fires.
  const isManipulating = useCallback(
    () =>
      held.get() ||
      throwActive.get() ||
      rescueActive.get() ||
      Date.now() < suppressPressUntil.get(),
    [held, throwActive, rescueActive, suppressPressUntil],
  );
  return {
    isManipulating,
    facing: motion?.facing ?? 1,
    motion:
      enabled && owned && motion?.revision === revision
        ? {
            ...motion,
            mode:
              state.phase === 'inspecting'
                ? ('inspect' as const)
                : state.phase === 'moving'
                  ? motion.mode
                  : ('idle' as const),
          }
        : undefined,
    dragging,
    throwing,
    rescue,
    flightTilt,
    gesture,
    actorRef,
    lift,
    scrollShift,
  };
}
