import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, Modal, View, useWindowDimensions } from 'react-native';
import { useGlobalSearchParams, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import X from 'lucide-react-native/icons/x';
import {
  APP_TOUR_KEY,
  APP_TOUR_STEPS,
  APP_TOUR_VERSION,
  TOUR_SPOTLIGHT_PADDING,
  appTourOffered,
  measureTourStep,
  showsAppTour,
  tourCardPlacement,
  tourReturnPath,
  tourStepRoute,
  useAppTour,
  type TourRect,
} from '@/lib/app-tour';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { readState, writeState } from '@/lib/storage';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { GauteAnimatedSprite } from './gaute-animated-sprite';
import { ModalSafeAreaProvider } from './ui/safe-area';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

/** Offered once on a fresh install; Settings can start it again. */
export function AppTour() {
  const phase = useAppTour((state) => state.phase);
  const path = usePathname();
  useEffect(() => {
    let active = true;
    readState<number>(APP_TOUR_KEY)
      .then((saved) => {
        if (active && !appTourOffered(saved)) useAppTour.getState().offer();
      })
      // If storage cannot be read, stay quiet rather than offer the tour on every launch.
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (phase === 'offer') return showsAppTour(path) ? <TourOffer path={path} /> : null;
  if (phase === 'touring') return <TourOverlay />;
  return null;
}

function rememberOffered() {
  void writeState(APP_TOUR_KEY, APP_TOUR_VERSION).catch(() => {});
}

function TourOffer({ path }: { path: string }) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const decline = () => {
    rememberOffered();
    useAppTour.getState().finish();
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={decline}>
      <ModalSafeAreaProvider>
        <View className="flex-1 items-center justify-center bg-black/60 p-4">
          <View
            accessibilityViewIsModal
            className="w-full max-w-sm items-center gap-3 rounded-xl border border-border bg-card p-5 shadow-md"
          >
            <GauteAnimatedSprite
              mode="wave"
              facing={1}
              spriteSize={72}
              animationId={0}
              animate={!reduceMotion}
              loop
            />
            <Text accessibilityRole="header" className="text-center text-lg font-semibold">
              {t('Welcome to Gaute')}
            </Text>
            <Text className="text-center text-sm leading-5 text-muted-foreground">
              {t('Find bars, compare beer prices and plan nights out with friends.')}
            </Text>
            <View className="w-full gap-2 pt-1">
              <Button
                onPress={() => {
                  rememberOffered();
                  useAppTour.getState().begin(path);
                }}
              >
                <Text>{t('Take the tour')}</Text>
              </Button>
              <Button variant="ghost" onPress={decline}>
                <Text>{t('Not now')}</Text>
              </Button>
            </View>
            <Text className="text-center text-xs text-muted-foreground">
              {t('You can take the tour later in Settings.')}
            </Text>
          </View>
        </View>
      </ModalSafeAreaProvider>
    </Modal>
  );
}

const CARD_MAX_WIDTH = 384;
const SPOTLIGHT_RADIUS = 14;
const MOVE = { duration: 260, easing: Easing.out(Easing.cubic) };

function TourOverlay() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const path = usePathname();
  const { section } = useGlobalSearchParams<{ section?: string }>();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { step, start, next, previous, finish } = useAppTour(
    useShallow((state) => ({
      step: state.step,
      start: state.start,
      next: state.next,
      previous: state.previous,
      finish: state.finish,
    })),
  );
  const tour = APP_TOUR_STEPS[step]!;
  const last = step === APP_TOUR_STEPS.length - 1;
  const route = tourStepRoute(step);
  const routeKey = route.pathname + (route.section ? '?section=' + route.section : '');
  const atRoute =
    path === route.pathname && (!route.section || (section ?? 'friends') === route.section);
  // The last measured spotlight stays until the next one is known, so it glides between steps.
  const [rect, setRect] = useState<TourRect>();
  const [shown, setShown] = useState<{ step: number; title: string; body: string }>();

  const close = () => {
    finish();
    const destination = tourReturnPath(start);
    if (path !== destination) navigation.open(destination, 'navigate');
  };
  const closeFromBack = useEffectEvent(close);

  // Only a new step navigates, so the tour never fights a route it did not open.
  const navigated = useRef('');
  useEffect(() => {
    if (navigated.current === routeKey) return;
    navigated.current = routeKey;
    if (!atRoute)
      navigation.open(
        route.section
          ? { pathname: route.pathname, params: { section: route.section } }
          : route.pathname,
        'navigate',
      );
  }, [routeKey, atRoute, route.pathname, route.section, navigation]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeFromBack();
      return true;
    });
    return () => subscription.remove();
  }, []);

  // A newly opened tab mounts and lays out over a few frames: wait for two
  // matching measurements, then fall back to a centred card without a spotlight.
  useEffect(() => {
    if (!atRoute) return;
    let active = true,
      timer: ReturnType<typeof setTimeout> | undefined,
      tries = 0,
      previousRect: TourRect | undefined;
    const size = { width: window.width, height: window.height };
    const attempt = () =>
      void measureTourStep(tour, size).then(({ rect: found, title, body }) => {
        if (!active) return;
        const settled =
          found &&
          previousRect &&
          found.x === previousRect.x &&
          found.y === previousRect.y &&
          found.width === previousRect.width &&
          found.height === previousRect.height;
        if (settled || ++tries >= 24) {
          setRect(found);
          setShown({ step, title, body });
          return;
        }
        previousRect = found;
        timer = setTimeout(attempt, 50);
      });
    attempt();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [atRoute, step, tour, window.width, window.height]);

  const spotlight = rect && {
    x: rect.x - TOUR_SPOTLIGHT_PADDING,
    y: rect.y - TOUR_SPOTLIGHT_PADDING,
    width: rect.width + TOUR_SPOTLIGHT_PADDING * 2,
    height: rect.height + TOUR_SPOTLIGHT_PADDING * 2,
  };
  const ready = shown?.step === step;
  const placement = tourCardPlacement(ready ? spotlight : undefined, window.height);
  const gutter = 16;
  const cardWidth = Math.min(
    CARD_MAX_WIDTH,
    window.width - insets.left - insets.right - gutter * 2,
  );
  const cardLeft = spotlight
    ? Math.min(
        Math.max(spotlight.x + spotlight.width / 2 - cardWidth / 2, insets.left + gutter),
        window.width - insets.right - gutter - cardWidth,
      )
    : (window.width - cardWidth) / 2;

  return (
    <View
      // Above the companion, so it never walks over the card's buttons.
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 10001,
      }}
      // Taps outside the card do nothing; the tour ends only from its own controls.
      onStartShouldSetResponder={() => true}
    >
      <Spotlight rect={ready ? spotlight : undefined} ring={colors.primary} />
      {ready && shown && (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            left: cardLeft,
            width: cardWidth,
            ...(placement.side === 'below'
              ? { top: Math.max(placement.offset, insets.top + gutter) }
              : placement.side === 'above'
                ? { bottom: Math.max(placement.offset, insets.bottom + gutter) }
                : { top: 0, bottom: 0, justifyContent: 'center' }),
          }}
        >
          <Animated.View
            key={step}
            entering={FadeIn.duration(180)}
            accessibilityViewIsModal
            className="gap-2 rounded-xl border border-border bg-card p-4 shadow-md"
          >
            <View className="flex-row items-start gap-2">
              <Text
                accessibilityRole="header"
                accessibilityLiveRegion="polite"
                className="min-w-0 flex-1 pt-2 text-base font-semibold"
              >
                {t(shown.title)}
              </Text>
              <Button
                variant="ghost"
                size="icon"
                className="-mr-2 -mt-2"
                accessibilityLabel={t('Close tour')}
                onPress={close}
              >
                <Icon as={X} size={18} className="text-muted-foreground" />
              </Button>
            </View>
            <Text className="text-sm leading-5 text-muted-foreground">{t(shown.body)}</Text>
            <View className="flex-row items-center justify-between gap-2 pt-1">
              <Text className="text-xs text-muted-foreground">
                {t('%{step} of %{total}', {
                  step: step + 1,
                  total: APP_TOUR_STEPS.length,
                })}
              </Text>
              <View className="flex-row gap-2">
                {step > 0 && (
                  <Button variant="ghost" size="sm" onPress={previous}>
                    <Text>{t('Back')}</Text>
                  </Button>
                )}
                <Button size="sm" onPress={() => (last ? close() : next())}>
                  <Text>{t(last ? 'Done' : 'Next')}</Text>
                </Button>
              </View>
            </View>
          </Animated.View>
        </View>
      )}
    </View>
  );
}

/**
 * Dim everything except a rounded hole: one view whose border is wider than the
 * window, so its inner edge is the hole. Without a target the hole closes and
 * the whole window dims.
 */
function Spotlight({ rect, ring }: { rect: TourRect | undefined; ring: string }) {
  const window = useWindowDimensions();
  const border = Math.ceil(Math.hypot(window.width, window.height)) + SPOTLIGHT_RADIUS;
  const target = rect ?? {
    x: window.width / 2,
    y: window.height / 2,
    width: 0,
    height: 0,
  };
  const x = useSharedValue(target.x),
    y = useSharedValue(target.y),
    width = useSharedValue(target.width),
    height = useSharedValue(target.height);
  useEffect(() => {
    x.set(withTiming(target.x, MOVE));
    y.set(withTiming(target.y, MOVE));
    width.set(withTiming(target.width, MOVE));
    height.set(withTiming(target.height, MOVE));
  }, [target.x, target.y, target.width, target.height, x, y, width, height]);
  const dim = useAnimatedStyle(() => ({
    left: x.value - border,
    top: y.value - border,
    width: width.value + border * 2,
    height: height.value + border * 2,
  }));
  const outline = useAnimatedStyle(() => ({
    left: x.value,
    top: y.value,
    width: width.value,
    height: height.value,
    opacity: width.value > 0 ? 1 : 0,
  }));
  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            borderWidth: border,
            borderRadius: SPOTLIGHT_RADIUS + border,
            borderColor: 'rgba(0, 0, 0, 0.6)',
          },
          dim,
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            borderWidth: 2,
            borderRadius: SPOTLIGHT_RADIUS,
            borderColor: ring,
          },
          outline,
        ]}
      />
    </>
  );
}
