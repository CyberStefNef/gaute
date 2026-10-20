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
  Easing,
  useDerivedValue,
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedRef,
  useAnimatedReaction,
  measure,
  useFrameCallback,
  withTiming,
  type SharedValue,
  type AnimatedRef,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { CompanionEngine } from './engine';
import type { CompanionBehavior } from './behavior';
import {
  armUserScroll,
  createScrollHandlers,
  isUserScroll,
  scrollAttachmentShift,
  idleScrollGesture,
  stepScrollGesture,
  type ScrollActivity,
} from './scroll-activity';
import { useScrollInput } from './scroll-input';
import { launchThrow, stepThrow } from './physics';
import {
  scrollRescueMode,
  scrollGestureAction,
  scrollRecoveryRegion,
  stepScrollRecovery,
  stepScrollLanding,
  scrollLandingSurface,
  type ScrollRescue,
} from './rescue';
import { usePointerDrag } from './pointer';
import { clampPoint } from './geometry';
import { rebaseScrollSurfaces, SurfaceRegistry } from './registry';
import { measureSurface } from './measure';
import type { MeasuredSurface, Rect, Leg, ScrollBinding, ScrollSource } from './types';

const WorldContext = createContext<SurfaceRegistry | null>(null);
const ScopeContext = createContext<string | undefined>(undefined);
const ScrollContext = createContext<{
  offset: SharedValue<number>;
  activity: SharedValue<ScrollActivity>;
  readOffset: () => number;
} | null>(null);
let nextSurface = 0;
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
  children,
}: {
  offset: SharedValue<number>;
  activity: SharedValue<ScrollActivity>;
  readOffset: () => number;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ offset, activity, readOffset }), [offset, activity, readOffset]);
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
) {
  const offset = useSharedValue(0);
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
  return {
    offset,
    activity,
    readOffset,
    onScroll: Platform.OS === 'android' ? handlers.onScroll : onScroll,
    begin: handlers.begin,
    recordOffset: handlers.recordOffset,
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
    return registry.register({
      scope: () => scene,
      measure: async () => {
        if (!ref.current) return undefined;
        const result = await measureSurface(ref, scroll, scrollContext?.readOffset);
        return result
          ? {
              id,
              ...latest.current,
              rect: result.rect,
              scroll: scroll
                ? {
                    offset: scroll,
                    baseline: result.baseline,
                    activity,
                    readOffset: scrollContext?.readOffset,
                  }
                : undefined,
            }
          : undefined;
      },
    });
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
  const liftProgress = useSharedValue(1),
    arc = useSharedValue(0);
  const [attachment, setAttachment] = useState<{ id: number; binding: ScrollBinding }>();
  const attached = useSharedValue(0);
  // Capture the actual shared value as a worklet dependency. A shared value
  // containing another shared value does not subscribe to the inner value.
  const scrollOffset = (scrollSource?.offset ?? attachment?.binding.offset) as
    | SharedValue<number>
    | undefined;
  const scrollActivity = (scrollSource?.activity ?? attachment?.binding.activity) as
    | SharedValue<ScrollActivity>
    | undefined;
  const readScrollOffset = scrollSource?.readOffset ?? attachment?.binding.readOffset;
  const baseline = attachment?.binding.baseline ?? 0,
    attachmentToken = attachment?.id ?? 0;
  const lift = useDerivedValue(() => -Math.sin(Math.PI * liftProgress.value) * arc.value);
  const scrollShift = useDerivedValue(() => {
    return scrollAttachmentShift(
      attached.value,
      attachmentToken,
      scrollOffset?.value ?? 0,
      baseline,
    );
  });
  const startX = useSharedValue(0),
    startY = useSharedValue(0),
    held = useSharedValue(false);
  const throwActive = useSharedValue(false),
    velocityX = useSharedValue(0),
    velocityY = useSharedValue(0);
  const throwSurfaces = useSharedValue<Rect[]>([]),
    throwBaseline = useSharedValue(0);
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
  const observedAttachment = useSharedValue(-1),
    observedOwner = useSharedValue('');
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
      cancelAnimation(liftProgress);
      x.set(point.x);
      y.set(point.y);
      arc.set(0);
      attached.set(0);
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
      liftProgress,
      arc,
      attached,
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
          if (!rescueActive.get() || scrollEpoch.get() !== epoch) return;
          const surfaces = rebaseScrollSurfaces(measured);
          const origin = y.get();
          const target = scrollLandingSurface({ x: x.get(), y: origin }, bounds, surfaces, mode);
          const point = clampPoint(
            target
              ? {
                  x: Math.max(target.rect.left + 18, Math.min(target.rect.right - 18, x.get())),
                  y: target.rect.top,
                }
              : { x: x.get(), y: bounds.bottom },
            bounds,
          );
          rescueX.set(point.x);
          rescueY.set(point.y);
          landingAge.set(0);
          landingBaseline.set(target?.scroll?.baseline ?? 0);
          landingFollowsScroll.set(!!target?.scroll);
          behavior.land(owner, controlToken.current);
          landing.set(true);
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
    ],
  );
  const finishThrow = useCallback(
    (settled: boolean) => {
      behavior.settled(owner, controlToken.current);
      if (settled) onRelease?.();
    },
    [onRelease, behavior, owner, controlToken],
  );
  const allowed = useSharedValue(enabled);
  const physicsFrame = useFrameCallback((frame) => {
    if (!allowed.value && rescueActive.value) {
      rescueActive.set(false);
      scheduleOnRN(finishRescue);
    }
    const dt = Math.max(1, Math.min(40, frame.timeSincePreviousFrame ?? 16));
    const scroll = readScrollOffset?.() ?? scrollOffset?.value ?? lastScroll.value;
    // Changing pages or measured bindings is not a user scroll. Prime on UI,
    // before the first frame can compare unrelated containers' offsets.
    const changedOwner = observedOwner.value !== owner;
    const changedContainer = observedAttachment.value !== attachmentToken || changedOwner;
    if (changedContainer) {
      observedAttachment.set(attachmentToken);
      observedOwner.set(owner);
      lastVisibleY.set(
        Math.max(bounds.top, Math.min(bounds.bottom, y.value + lift.value - scrollShift.value)),
      );
    }
    const delta = changedContainer ? 0 : scroll - lastScroll.value;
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
        if (opposite && reversalDistance.value >= 160 && Math.abs(gestureIntent.velocity) > 1100) {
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
          rescueActive.set(false);
          scheduleOnRN(finishRescue);
        }
      }
      return;
    }
    if (!throwActive.value) return;
    if (!allowed.value) {
      throwActive.set(false);
      scheduleOnRN(finishThrow, false);
      return;
    }
    const shift = scrollOffset ? scrollOffset.value - throwBaseline.value : 0;
    const surfaces = throwSurfaces.value.map((rect) => ({
      ...rect,
      top: rect.top - shift,
      bottom: rect.bottom - shift,
    }));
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
      throwActive.set(false);
      scheduleOnRN(finishThrow, true);
    }
  }, false);
  useEffect(() => {
    allowed.set(enabled && owned);
    if (!enabled || !owned) {
      // A hidden renderer's frame callback may be stopped before it observes
      // the gate. Clear transport flags now so an old throw cannot resume later.
      throwActive.set(false);
      rescueActive.set(false);
      held.set(false);
    }
  }, [allowed, enabled, owned, throwActive, rescueActive, held]);
  useEffect(() => {
    physicsFrame.setActive(throwing || !!rescue || (enabled && !!scrollOffset));
    return () => physicsFrame.setActive(false);
  }, [physicsFrame, throwing, rescue, enabled, scrollOffset]);
  useEffect(() => {
    lastScroll.set(scrollOffset?.get() ?? 0);
    lastVisibleY.set(
      Math.max(bounds.top, Math.min(bounds.bottom, y.get() + lift.get() - scrollShift.get())),
    );
  }, [
    attachmentToken,
    enabled,
    scrollOffset,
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
        throwSurfaces.set(surfaces.map(({ rect }) => rect));
        throwBaseline.set(scrollOffset?.get() ?? 0);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [throwing, revision, readSurfaces, throwSurfaces, throwBaseline, scrollOffset]);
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
        cancelAnimation(liftProgress);
        y.set(y.get() + lift.get() - scrollShift.get());
        arc.set(0);
        attached.set(0);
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
      liftProgress,
      arc,
      attached,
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
          cancelAnimation(liftProgress);
          y.set(y.value + lift.value - scrollShift.value);
          arc.set(0);
          attached.set(0);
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
      liftProgress,
      arc,
      attached,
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
    if (!enabled || dragging || throwing || rescue) return;
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    const execute = (
      plan: NonNullable<ReturnType<CompanionEngine['plan']>>,
      surfaces: MeasuredSurface[],
    ) => {
      if (!alive || !behavior.owns(owner) || behavior.getSnapshot().token !== behaviorToken) return;
      const { leg, token } = plan;
      const surface = surfaces.find((item) => item.id === leg.surfaceId);
      behavior.updateMotion(owner, behaviorToken, leg.mode, surface?.id);
      setMotion({ id: ++sequence.current, mode: leg.mode, facing: leg.facing, surface, revision });
      // Each leg starts only after the preceding UI animation has finished.
      x.set(leg.from.x);
      y.set(leg.from.y);
      x.set(withTiming(leg.to.x, { duration: leg.duration, easing: Easing.linear }));
      y.set(withTiming(leg.to.y, { duration: leg.duration, easing: Easing.linear }));
      arc.set(leg.arc);
      liftProgress.set(0);
      const finishLeg = () => {
        if (!alive || !behavior.owns(owner) || behavior.getSnapshot().token !== behaviorToken)
          return;
        const next = engine.advance(token);
        if (next) execute(next, surfaces);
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
      };
      liftProgress.set(
        withTiming(1, { duration: leg.duration, easing: Easing.linear }, (finished) => {
          if (finished) scheduleOnRN(finishLeg);
        }),
      );
    };
    const step = async () => {
      const measured = await readSurfaces().catch(() => []);
      if (!alive || !behavior.owns(owner) || behavior.getSnapshot().token !== behaviorToken) return;
      const surfaces = rebaseScrollSurfaces(measured);
      throwSurfaces.set(surfaces.map(({ rect }) => rect));
      const rawY = y.get() + lift.get() - scrollShift.get();
      const recentScroll = scrollGesture.get();
      const recovery = scrollRescueMode(recentScroll.velocity, recentScroll.distance);
      if (recovery && isUserScroll(scrollActivity?.get(), owner)) {
        // A virtualized list may invalidate its layout before the next UI frame
        // observes the scroll. Preserve that exit across cleanup and rescue here.
        const point = clampPoint({ x: x.get(), y: lastVisibleY.get() }, bounds);
        startRescue(recovery, point);
        return;
      }
      const current = clampPoint({ x: x.get(), y: rawY }, bounds);
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(liftProgress);
      x.set(current.x);
      y.set(current.y);
      arc.set(0);
      attached.set(0);
      const command = behavior.getSnapshot();
      const plan = engine.plan(current, bounds, surfaces, {
        intent: command.phase === 'ready' ? command.intent : 'rest',
        target: command.intent === 'focus' ? command.target : undefined,
        strollDistance: behavior.policy.strollDistance,
      });
      if (!plan) return;
      // A journey stays in one scroll coordinate system, including its inspection.
      const platformBinding = surfaces.find((item) => item.id === plan.surface?.id)?.scroll;
      // Observe the active scroll container even while standing on the viewport
      // floor, but only carry the actor with content when supported by a platform.
      const binding = platformBinding ?? surfaces.find((item) => item.scroll)?.scroll;
      if (binding) {
        const id = ++sequence.current;
        setAttachment({ id, binding });
        attached.set(platformBinding ? id : 0);
      } else setAttachment(undefined);
      if (command.phase !== 'ready') {
        if (plan.leg.mode === 'fall') behavior.focus(owner, undefined, 'recover');
        else
          setMotion({
            id: ++sequence.current,
            mode: 'idle',
            facing: plan.leg.facing,
            surface: surfaces.find((item) => item.id === plan.surface?.id),
            revision,
          });
        return;
      }
      if (behavior.beginMotion(owner, plan.leg.mode, plan.surface?.id) === undefined) return;
      execute(plan, surfaces);
    };
    timer = setTimeout(() => {
      void step();
    }, 40);
    return () => {
      alive = false;
      clearTimeout(timer);
      engine.cancel();
      behavior.cancel(owner, behaviorToken);
      if (rescueActive.get()) return;
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(liftProgress);
      // Keep the raw scroll displacement so a new layout cannot silently turn
      // an offscreen exit into an ordinary edge landing. The host clips display.
      y.set(y.get() + lift.get() - scrollShift.get());
      arc.set(0);
      attached.set(0);
    };
  }, [
    engine,
    enabled,
    dragging,
    throwing,
    rescue,
    bounds,
    readSurfaces,
    revision,
    x,
    y,
    lift,
    scrollShift,
    arc,
    liftProgress,
    attached,
    throwSurfaces,
    rescueActive,
    lastVisibleY,
    startRescue,
    behavior,
    owner,
    behaviorToken,
    scrollActivity,
    scrollGesture,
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
