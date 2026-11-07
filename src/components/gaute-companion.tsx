import { useShallow } from 'zustand/react/shallow';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  AppState,
  Keyboard,
  Platform,
  Pressable,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import CircleUserRound from 'lucide-react-native/icons/circle-user-round';
import {
  GAUTE_ACCOUNT_DURATION,
  GAUTE_SHEET_DURATION,
  gauteInteractionPose,
} from '@/lib/gaute-interactions';
import { useGaute } from '@/lib/gaute-context';
import { gauteFlightPose, gauteTabPoint } from '@/lib/gaute-presence';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import type { CompanionMode, CompanionPixel } from '@/lib/map-companion';
import { GauteSprite } from './gaute-map-avatar';
import { GauteAnimatedSprite } from './gaute-animated-sprite';
import { Text } from './ui/text';
import { GestureDetector } from 'react-native-gesture-handler';
import { useGauteRoaming } from './use-gaute-roaming';
import { webAttributes } from '@/lib/web-attributes';
import { sheetForPath, tabForPath } from '@/lib/navigation';
import { readGauteSurfaces } from '@/lib/gaute-world';

function Host({ children }: { children: ReactNode }) {
  return Platform.OS === 'ios' ? <FullWindowOverlay>{children}</FullWindowOverlay> : children;
}

/** Transparent sibling of navigation; only Gaute's 48px button receives touches. */
export function GauteCompanion({
  layer = 'app',
  transitionProgress,
}: {
  layer?: 'app' | 'filters' | 'route' | 'invite';
  transitionProgress?: SharedValue<number>;
}) {
  const presence = useGaute();
  const state = useSyncExternalStore(
    presence.subscribe,
    presence.getSnapshot,
    presence.getSnapshot,
  );
  const behavior = useSyncExternalStore(
    presence.behavior.subscribe,
    presence.behavior.getSnapshot,
    presence.behavior.getSnapshot,
  );
  const path = usePathname();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const { t } = useTranslation();
  const { plan, ready } = useStore(
    useShallow((state) => ({ plan: state.plan, ready: state.ready })),
  );
  const [active, setActive] = useState(
    AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
  );
  const [reduced, setReduced] = useState(false);
  const [keyboard, setKeyboard] = useState(0);
  const greetings = useRef(0);
  const previousPlan = useRef<typeof plan | undefined>(undefined);
  const home = (path === '/' || !!tabForPath(path)) && layer === 'app';
  // The primary navigation stays visible on stack pages too.
  const aboveTabs = layer === 'app' && !sheetForPath(path);
  const flight = state.flight;
  const finishFlight = useCallback(
    (id: number) => {
      // Let the final overlay pose reach the display before revealing the marker.
      requestAnimationFrame(() => requestAnimationFrame(() => presence.finishFlight(id)));
    },
    [presence],
  );
  const interaction = state.interaction;
  const layerVisible = presence.companionLayer() === layer;
  const preparingSheet = layer !== 'app' && state.overlay === layer && !layerVisible;
  const sheetReady = useRef({ layout: false, sprite: false });
  const claimSheet = useCallback(() => {
    if (layer !== 'app' && sheetReady.current.layout && sheetReady.current.sprite)
      presence.mountSheet(layer, interaction?.id);
  }, [presence, layer, interaction?.id]);
  const sheetHostRef = useCallback((node: ViewInstance | null) => {
    if (!node) sheetReady.current = { layout: false, sprite: false };
  }, []);
  const spriteReady = useCallback(() => {
    sheetReady.current.sprite = true;
    claimSheet();
  }, [claimSheet]);
  const layoutReady = useCallback(() => {
    sheetReady.current.layout = true;
    claimSheet();
  }, [claimSheet]);
  const finishInteraction = useCallback(
    (id: number) => {
      requestAnimationFrame(() => requestAnimationFrame(() => presence.finishInteraction(id)));
    },
    [presence],
  );
  useLayoutEffect(claimSheet, [claimSheet, interaction?.id, state.overlay]);
  const visible = ready && layerVisible && (layer !== 'app' || !presence.mapVisible());
  const tabPoint = gauteTabPoint(
    state.tab,
    width,
    height,
    insets.bottom,
    presence.tabs.get(state.tab),
  );
  const dockX = home ? tabPoint.x : Math.min(width - 36, (width + 680) / 2);
  const dockY = Math.max(
    insets.top + 100,
    keyboard
      ? height - keyboard - 8
      : aboveTabs
        ? (presence.tabs.get(state.tab)?.top ?? height - insets.bottom - 52) - 4
        : height - insets.bottom - 8,
  );
  const inFlight = !!flight || !!interaction;
  const contentBottom = aboveTabs
    ? (presence.tabs.get(state.tab)?.top ?? height - insets.bottom - 52)
    : height;
  const pose: CompanionMode =
    behavior.phase === 'reacting' ? (behavior.mode as CompanionMode) : 'idle';
  const x = useSharedValue(dockX),
    y = useSharedValue(dockY);
  const startX = useSharedValue(dockX),
    startY = useSharedValue(dockY);
  const entranceX = useSharedValue(tabPoint.x),
    entranceY = useSharedValue(tabPoint.y);
  const exitX = useSharedValue(tabPoint.x),
    exitY = useSharedValue(tabPoint.y);
  const progress = useSharedValue(1),
    flying = useSharedValue(false);
  const localProgress = useSharedValue(0);
  const sceneProgress = transitionProgress ?? localProgress;
  const sceneOrigin = useSharedValue({ x: dockX, y: dockY });
  const sceneAnchor = useSharedValue({ x: dockX, y: dockY });
  const sceneDestination = useSharedValue({ x: dockX, y: dockY });
  const sceneExit = useSharedValue({ x: dockX, y: dockY });
  const capturedOrigin = useSharedValue<{ id: number; point: CompanionPixel } | null>(null);
  // Capture scalars rather than the previous handoff and its reader. Repeated
  // navigation must not retain a chain of old worklet closures and hosts.
  const interactionKind = interaction?.kind;
  const surface = layer !== 'app' ? '/' + layer : home ? state.tab : path;
  const {
    actorRef,
    isManipulating,
    gesture,
    motion: roamMotion,
    facing: roamFacing,
    dragging,
    throwing,
    rescue,
    flightTilt,
    lift: roamLift,
    scrollShift: roamScrollShift,
    bounds: roamBounds,
  } = useGauteRoaming({
    presence,
    x,
    y,
    surface,
    enabled:
      visible &&
      active &&
      !reduced &&
      !state.paused &&
      !inFlight &&
      pose === 'idle' &&
      (!home || state.tab !== 'map'),
    interactive: visible && active && !inFlight && !state.paused && !reduced,
    width,
    height,
    top: insets.top,
    bottom: keyboard || (aboveTabs ? height - contentBottom : insets.bottom),
    revision: state.pageRevision,
  });
  const animationId =
    interaction?.id ??
    flight?.id ??
    (pose !== 'idle' ? behavior.token : undefined) ??
    -(roamMotion?.id ?? 0);
  const moving = throwing || !!rescue || ['walk', 'climb', 'jump'].includes(roamMotion?.mode ?? '');
  const actorStyle = () => {
    'worklet';
    const p = interaction
      ? gauteInteractionPose(
          interaction.kind,
          sceneProgress.value,
          sceneOrigin.value,
          sceneAnchor.value,
          sceneDestination.value,
          insets.top + 8,
          height,
          sceneExit.value,
        )
      : flying.value
        ? gauteFlightPose(
            progress.value,
            { x: startX.value, y: startY.value },
            { x: entranceX.value, y: entranceY.value },
            { x: exitX.value, y: exitY.value },
            { x: x.value, y: y.value },
          )
        : {
            x: x.value,
            y: Math.max(
              roamBounds.top,
              Math.min(roamBounds.bottom, y.value + roamLift.value - roamScrollShift.value),
            ),
            scale: 1,
            rotation: 0,
            opacity: 1,
          };
    const bakedSquash =
      interaction &&
      interaction.kind !== 'account' &&
      sceneProgress.value >= 0.33 &&
      sceneProgress.value < 0.5;
    return {
      opacity: p.opacity,
      transform: [
        { translateX: bakedSquash ? Math.round(p.x - 24) : p.x - 24 },
        { translateY: bakedSquash ? Math.round(p.y - 48) : p.y - 48 },
        { translateY: 24 },
        { rotate: `${p.rotation + (interaction || flying.value ? 0 : flightTilt.value)}deg` },
        { scaleX: bakedSquash ? 1 : 'scaleX' in p ? p.scaleX : p.scale },
        { scaleY: bakedSquash ? 1 : 'scaleY' in p ? p.scaleY : p.scale },
        { translateY: -24 },
      ],
    };
  };
  const animated = useAnimatedStyle(actorStyle);
  const hitStyle = useAnimatedStyle(actorStyle);
  const normalSprite = useAnimatedStyle(() => ({
    opacity:
      interaction &&
      interaction.kind !== 'account' &&
      sceneProgress.value >= 0.33 &&
      sceneProgress.value < 0.5
        ? 0
        : 1,
  }));
  const squashSprite = useAnimatedStyle(() => ({
    opacity:
      interaction &&
      interaction.kind !== 'account' &&
      sceneProgress.value >= 0.33 &&
      sceneProgress.value < 0.5
        ? 1
        : 0,
  }));
  const accountEcho = useAnimatedStyle(() => ({
    opacity:
      interaction?.kind === 'account'
        ? Math.max(0, 1 - Math.max(0, sceneProgress.value - 0.4) * 10)
        : 0,
  }));
  useLayoutEffect(() => {
    if (layer === 'app') presence.setRoute(path);
  }, [presence, path, layer]);
  useEffect(() => {
    if (layer === 'app') presence.behavior.configure({ active, reduced });
  }, [presence, active, reduced, layer]);
  useEffect(() => {
    if (!visible) return;
    return presence.attachPage((id) => {
      'worklet';
      if (capturedOrigin.value?.id === id) return capturedOrigin.value.point;
      const current = interactionKind
        ? gauteInteractionPose(
            interactionKind,
            sceneProgress.get(),
            sceneOrigin.get(),
            sceneAnchor.get(),
            sceneDestination.get(),
            insets.top + 8,
            height,
            sceneExit.get(),
          )
        : flying.value
          ? gauteFlightPose(
              progress.value,
              { x: startX.value, y: startY.value },
              { x: entranceX.value, y: entranceY.value },
              { x: exitX.value, y: exitY.value },
              { x: x.value, y: y.value },
            )
          : { x: x.value, y: y.value + roamLift.value - roamScrollShift.value };
      const point = { x: current.x, y: current.y };
      // App and sheet presenters share this sample even if the first presenter
      // has already installed the destination before the other one runs.
      capturedOrigin.set({ id, point });
      return point;
    });
  }, [
    visible,
    presence,
    interactionKind,
    capturedOrigin,
    flying,
    progress,
    startX,
    startY,
    entranceX,
    entranceY,
    exitX,
    exitY,
    sceneProgress,
    sceneOrigin,
    sceneAnchor,
    sceneDestination,
    sceneExit,
    insets.top,
    height,
    x,
    y,
    roamLift,
    roamScrollShift,
  ]);
  useLayoutEffect(() => {
    if (!layerVisible && !preparingSheet) return;
    if (!interaction || !active || reduced || state.paused) {
      if (!transitionProgress) sceneProgress.set(preparingSheet ? 0 : 1);
      if (interaction) presence.finishInteraction(interaction.id);
      return;
    }
    scheduleOnUI(() => {
      'worklet';
      cancelAnimation(x);
      cancelAnimation(y);
      const origin = interaction.origin ??
        interaction.readOrigin?.(interaction.id) ?? {
          x: x.get(),
          y: y.get() + roamLift.get() - roamScrollShift.get(),
        };
      sceneOrigin.set({
        x: Math.max(32, Math.min(width - 32, origin.x)),
        y: Math.max(insets.top + 50, Math.min(height - insets.bottom - 12, origin.y)),
      });
      sceneAnchor.set(interaction.anchor ?? { x: width - 44, y: insets.top + 31 });
      const destination =
        interaction.kind === 'account'
          ? { x: Math.max(48, (width - Math.min(width, 760)) / 2 + 48), y: insets.top + 150 }
          : {
              x: Math.max(48, Math.min(width - 48, origin.x + (origin.x < width / 2 ? 95 : -95))),
              y: insets.top + 140,
            };
      sceneDestination.set(destination);
      sceneExit.set(destination);
      x.set(destination.x);
      y.set(destination.y);
      if (transitionProgress) {
        if (sceneProgress.get() >= 1) scheduleOnRN(finishInteraction, interaction.id);
        return;
      }
      sceneProgress.set(0);
      const owner = interaction.kind === 'account' ? 'app' : interaction.kind;
      if (!layerVisible || owner !== layer) return;
      const id = interaction.id;
      sceneProgress.set(
        withTiming(
          1,
          {
            duration:
              interaction.kind === 'account' ? GAUTE_ACCOUNT_DURATION : GAUTE_SHEET_DURATION,
            easing: Easing.linear,
          },
          (finished) => {
            if (finished && owner !== 'app') scheduleOnRN(finishInteraction, id);
          },
        ),
      );
    });
    return () => {
      scheduleOnUI(() => {
        'worklet';
        if (!transitionProgress) cancelAnimation(sceneProgress);
      });
    };
  }, [
    interaction,
    layerVisible,
    preparingSheet,
    layer,
    finishInteraction,
    active,
    reduced,
    state.paused,
    width,
    height,
    insets.top,
    insets.bottom,
    presence,
    sceneOrigin,
    sceneAnchor,
    sceneDestination,
    sceneExit,
    sceneProgress,
    x,
    y,
    roamLift,
    roamScrollShift,
    transitionProgress,
  ]);
  useEffect(() => {
    if (interaction?.kind !== 'account' || !state.profileIcon) return;
    const rect = state.profileIcon;
    const point = { x: (rect.left + rect.right) / 2, y: rect.top };
    sceneExit.set({ x: point.x, y: (rect.top + rect.bottom) / 2 });
    sceneDestination.set(point);
    x.set(point.x);
    y.set(point.y);
  }, [interaction, state.profileIcon, sceneExit, sceneDestination, x, y]);
  useEffect(() => {
    let alive = true,
      changed = false;
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      changed = true;
      setReduced(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive && !changed) setReduced(value);
      })
      .catch(() => {});
    const lifecycle = AppState.addEventListener('change', (value) => setActive(value === 'active'));
    const show = Keyboard.addListener('keyboardDidShow', (event) =>
      setKeyboard(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => {
      alive = false;
      motion.remove();
      lifecycle.remove();
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => {
    if (!interaction || !visible || reduced || state.paused) return;
    let alive = true;
    // Measure after the sheet has risen or the account page has mounted. Land
    // on a real control so normal roaming doesn't immediately fall away again.
    const timer = setTimeout(
      () => {
        void readGauteSurfaces(presence.world, surface)
          .then((surfaces) => {
            if (!alive || presence.getSnapshot().interaction?.id !== interaction.id) return;
            if (interaction.kind === 'account' && presence.getSnapshot().profileIcon) return;
            const landing = surfaces
              .filter(
                ({ rect }) =>
                  rect.top >= insets.top + 60 &&
                  rect.top < height - 100 &&
                  rect.right - rect.left >= 60,
              )
              .sort((a, b) => a.rect.top - b.rect.top)[0];
            if (!landing) return;
            scheduleOnUI(() => {
              'worklet';
              const point = {
                x: Math.max(
                  landing.rect.left + 20,
                  Math.min(landing.rect.right - 20, sceneDestination.get().x),
                ),
                y: landing.rect.top,
              };
              sceneDestination.set(point);
              x.set(point.x);
              y.set(point.y);
            });
          })
          .catch(() => {});
      },
      interaction.kind === 'account' ? 180 : 620,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [
    interaction,
    visible,
    reduced,
    state.paused,
    presence,
    surface,
    insets.top,
    height,
    sceneDestination,
    x,
    y,
  ]);
  useEffect(() => {
    if (layer !== 'app' || !ready) return;
    const previous = previousPlan.current;
    previousPlan.current = plan;
    if (!previous) return;
    const before = new Set(previous.map((row) => row.venueId)),
      after = new Set(plan.map((row) => row.venueId));
    if (after.size > before.size) presence.react('flip');
    else if (after.size < before.size) presence.react('slide');
    else if (
      plan.some((row) => {
        const old = previous.find((item) => item.id === row.id);
        return (
          old &&
          (row.done !== old.done ||
            JSON.stringify(row.beerCounts) !== JSON.stringify(old.beerCounts))
        );
      })
    )
      presence.react('balance');
  }, [plan, ready, presence, layer]);
  useEffect(() => {
    if (flight || interaction) return;
    scheduleOnUI(() => {
      'worklet';
      x.set(Math.max(roamBounds.left, Math.min(roamBounds.right, x.value)));
      y.set(Math.max(roamBounds.top, Math.min(roamBounds.bottom, y.value)));
    });
  }, [roamBounds, flight, interaction, x, y]);
  useEffect(() => {
    if (layer !== 'app') return;
    if (!flight || !home || !active || reduced || state.paused) {
      flying.set(false);
      if (flight) presence.finishFlight(flight.id, true);
      return;
    }
    const entrance = gauteTabPoint(
      flight.from,
      width,
      height,
      insets.bottom,
      presence.tabs.get(flight.from),
    );
    const exit = gauteTabPoint(
      flight.to,
      width,
      height,
      insets.bottom,
      presence.tabs.get(flight.to),
    );
    scheduleOnUI(() => {
      'worklet';
      const current = flying.value
        ? gauteFlightPose(
            progress.value,
            { x: startX.value, y: startY.value },
            { x: entranceX.value, y: entranceY.value },
            { x: exitX.value, y: exitY.value },
            { x: x.value, y: y.value },
          )
        : { x: x.value, y: y.value };
      const origin = flight.origin?.point ?? flight.readOrigin?.(flight.id) ?? current;
      startX.set(Math.max(24, Math.min(width - 24, origin.x)));
      startY.set(Math.max(insets.top + 48, Math.min(height - insets.bottom - 24, origin.y)));
      entranceX.set(entrance.x);
      entranceY.set(entrance.y);
      exitX.set(exit.x);
      exitY.set(exit.y);
      flying.set(true);
      progress.set(0);
      const id = flight.id;
      const target = flight.to === 'map' ? 0.5 : 1;
      progress.set(
        withTiming(target, { duration: 780 * target, easing: Easing.linear }, (finished) => {
          if (finished && target === 1) scheduleOnRN(finishFlight, id);
        }),
      );
    });
    return () => {
      scheduleOnUI(() => {
        'worklet';
        cancelAnimation(progress);
      });
    };
    // Arrival measurements retarget the flight, rather than restarting it.
  }, [
    flight,
    finishFlight,
    layer,
    home,
    active,
    reduced,
    state.paused,
    width,
    height,
    insets.bottom,
    insets.top,
    presence,
    startX,
    startY,
    entranceX,
    entranceY,
    exitX,
    exitY,
    flying,
    progress,
    x,
    y,
  ]);
  // A destination may arrive from the map after navigation already committed.
  useEffect(() => {
    if (!flight) return;
    const destination = state.arrival?.point ?? { x: dockX, y: dockY };
    x.set(destination.x);
    y.set(destination.y);
  }, [flight, state.arrival, dockX, dockY, reduced, x, y]);
  useEffect(() => {
    if (!flight || flight.to !== 'map' || !state.arrival || !active || reduced || state.paused)
      return;
    const id = flight.id;
    // Wait inside the destination tab while the native map mounts. The outward
    // throw starts only with a measured landing; completion transfers ownership.
    scheduleOnUI(() => {
      'worklet';
      progress.set(
        withTiming(
          1,
          { duration: 780 * (1 - progress.value), easing: Easing.linear },
          (finished) => {
            if (finished) scheduleOnRN(finishFlight, id);
          },
        ),
      );
    });
  }, [
    flight,
    state.arrival,
    layer,
    home,
    width,
    height,
    insets.top,
    insets.bottom,
    active,
    reduced,
    state.paused,
    progress,
    finishFlight,
  ]);
  if ((!visible && !preparingSheet) || !active || !ready) return null;
  const mode =
    reduced || state.paused
      ? 'idle'
      : inFlight
        ? 'jump'
        : dragging
          ? 'wave'
          : throwing
            ? 'jump'
            : rescue
              ? rescue
              : pose !== 'idle'
                ? pose
                : (roamMotion?.mode ?? 'idle');
  return (
    <Host>
      <View
        {...webAttributes({ companionIgnore: 'true' })}
        pointerEvents={!visible || inFlight ? 'none' : 'box-none'}
        ref={layer === 'app' ? undefined : sheetHostRef}
        onLayout={layer === 'app' ? undefined : layoutReady}
        style={{
          opacity: visible ? 1 : 0,
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 10000,
          overflow: 'hidden',
        }}
      >
        {interaction?.kind === 'account' && !reduced && !state.paused && (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                left: (interaction.anchor?.x ?? width - 44) - 11,
                top: (interaction.anchor?.y ?? insets.top + 31) - 11,
              },
              accountEcho,
            ]}
          >
            <CircleUserRound size={22} color={colors.primary} />
          </Animated.View>
        )}
        <View
          pointerEvents="box-none"
          collapsable={false}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: contentBottom,
            overflow: 'hidden',
          }}
        >
          {/* Android must hit this 48px view to register its pan gesture. */}
          <GestureDetector gesture={gesture}>
            <Animated.View
              pointerEvents="auto"
              style={[{ position: 'absolute', top: 0, left: 0, width: 48, height: 48 }, hitStyle]}
            >
              <Pressable
                ref={actorRef}
                testID="gaute-app-companion"
                {...webAttributes({
                  gauteBehavior: behavior.phase,
                  gauteOwner: behavior.owner,
                  gauteToken: String(behavior.token),
                  gauteInteraction: interaction?.kind ?? '',
                  gauteLayer: layer,
                })}
                disabled={inFlight}
                pointerEvents={inFlight ? 'none' : 'auto'}
                accessibilityRole="button"
                accessibilityLabel={
                  state.paused
                    ? t('Gaute is resting. Resume exploring.')
                    : t('Gaute, your companion')
                }
                accessibilityHint={t('Tap for a greeting or glass trick. Hold to pause or resume.')}
                onPress={(event) => {
                  event.stopPropagation();
                  if (isManipulating()) return;
                  if (state.paused) presence.togglePause();
                  else if (mode === 'inspect' && roamMotion?.spot?.action) roamMotion.spot.action();
                  else
                    presence.react((['wave', 'flip', 'balance'] as const)[greetings.current++ % 3]);
                }}
                onLongPress={(event) => {
                  event.stopPropagation();
                  if (isManipulating()) return;
                  presence.togglePause();
                }}
                style={{ width: 48, height: 48, justifyContent: 'flex-end', alignItems: 'center' }}
              ></Pressable>
            </Animated.View>
          </GestureDetector>
        </View>
        <Animated.View
          pointerEvents="none"
          style={[{ position: 'absolute', top: 0, left: 0, width: 48, height: 48 }, animated]}
        >
          <View style={{ width: 48, height: 48, justifyContent: 'flex-end', alignItems: 'center' }}>
            <Animated.View style={[{ flexShrink: 0 }, normalSprite]}>
              <GauteAnimatedSprite
                mode={mode}
                animationId={animationId}
                animate={
                  active &&
                  !reduced &&
                  !state.paused &&
                  visible &&
                  (inFlight || pose !== 'idle' || moving)
                }
                loop={mode === 'walk' || mode === 'climb' || throwing || !!rescue}
                facing={roamFacing}
                spriteSize={42}
                onLoad={layer === 'app' ? undefined : spriteReady}
              />
            </Animated.View>
            {interaction && interaction.kind !== 'account' && (
              <Animated.View
                pointerEvents="none"
                style={[{ position: 'absolute', left: -8, bottom: 0 }, squashSprite]}
              >
                <GauteSprite mode="squash" frame={0} facing={roamFacing} spriteSize={64} />
              </Animated.View>
            )}
          </View>
          {state.paused && (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                bottom: 50,
                right: 0,
                width: 112,
                borderRadius: 12,
                padding: 7,
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Text style={{ fontSize: 11, lineHeight: 14, color: colors.foreground }}>
                {t('Resume exploring')}
              </Text>
            </View>
          )}
          {!state.paused && !inFlight && mode === 'inspect' && roamMotion?.spot && (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                bottom: 48,
                ...(roamMotion.facing === 1 ? { left: 0 } : { right: 0 }),
                width: 124,
                borderRadius: 12,
                padding: 7,
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  bottom: -4,
                  left: roamMotion.facing === 1 ? 16 : 100,
                  width: 7,
                  height: 7,
                  backgroundColor: colors.card,
                  borderBottomWidth: 1,
                  borderRightWidth: 1,
                  borderColor: colors.border,
                  transform: [{ rotate: '45deg' }],
                }}
              />
              <Text
                numberOfLines={2}
                style={{ fontSize: 11, lineHeight: 14, color: colors.foreground }}
              >
                {roamMotion.spot.label}
              </Text>
            </View>
          )}
        </Animated.View>
      </View>
    </Host>
  );
}
