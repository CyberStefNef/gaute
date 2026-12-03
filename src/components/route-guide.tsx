import { useEffect } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useAppTheme } from '@/lib/appearance';
import { useGaute } from '@/lib/gaute-context';
import { useTranslation } from '@/lib/language';
import {
  ROUTE_GUIDE_START_LABELS,
  ROUTE_GUIDE_STARTS,
  routeGuideKinds,
  type RouteGuideKind,
  type RouteGuideStart,
  type RouteGuideStep,
} from '@/lib/route-guide';
import { GauteAnimatedSprite } from './gaute-animated-sprite';

/**
 * Gaute asks what kind of night it is, suggests straight away and keeps the
 * answers above the result. Every planner setting stays under All options.
 */
export function RouteGuide({
  step,
  kind,
  start,
  lastStop,
  status,
  found,
  message,
  onKind,
  onStart,
  onStep,
  onAllOptions,
}: {
  step: RouteGuideStep;
  kind?: RouteGuideKind;
  start: RouteGuideStart;
  /** The last bar on Tonight; with one, the night continues from there. */
  lastStop?: string;
  status: 'ready' | 'locating' | 'searching' | 'found';
  /** What Gaute says about the suggestion on screen. */
  found?: string;
  /** A translated problem to say instead of the usual line. */
  message?: string;
  onKind: (kind: RouteGuideKind) => void;
  onStart: (start: RouteGuideStart) => void;
  onStep: (step: RouteGuideStep) => void;
  onAllOptions: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const gaute = useGaute();
  const reduceMotion = useReducedMotion();
  // One Gaute at a time: the roaming companion waits while he talks here.
  useEffect(() => {
    gaute.setSpeaking(true);
    return () => gaute.setSpeaking(false);
  }, [gaute]);
  const continuing = !!lastStop;
  const kinds = routeGuideKinds(continuing);
  const busy = status === 'locating' || status === 'searching';
  const startLabel = (value: RouteGuideStart) =>
    value === 'last'
      ? t('From %{bar}', { bar: lastStop ?? '' })
      : t(ROUTE_GUIDE_START_LABELS[value]);
  const line =
    status === 'locating'
      ? t('Finding you…')
      : message ||
        (step === 'kind'
          ? t(continuing ? 'Where next?' : 'What kind of night?')
          : step === 'start'
            ? t('Where should we start?')
            : status === 'searching'
              ? t('Looking for cheap beer…')
              : (status === 'found' && found) || t('Ready when you are.'));
  const choice = (key: string, label: string, selected: boolean, answer: () => void) => (
    <Button
      key={key}
      variant={selected ? 'default' : 'outline'}
      className="min-h-12"
      disabled={busy}
      accessibilityState={{ selected, disabled: busy }}
      onPress={answer}
    >
      <Text numberOfLines={1} className="text-base">
        {label}
      </Text>
    </Button>
  );
  const answer = (target: RouteGuideStep, label: string, change: string, fixed = false) => (
    <Button
      variant="secondary"
      size="sm"
      className={fixed ? 'min-h-11 shrink-0' : 'min-h-11 max-w-full shrink'}
      disabled={busy}
      accessibilityLabel={change + ': ' + label}
      onPress={() => onStep(target)}
    >
      <Text numberOfLines={1}>{label}</Text>
    </Button>
  );
  return (
    <View className="gap-3">
      <View className="flex-row items-end gap-2">
        <GauteAnimatedSprite
          mode={status === 'searching' ? 'walk' : status === 'found' ? 'balance' : 'wave'}
          facing={1}
          spriteSize={64}
          animationId={step === 'kind' ? 0 : step === 'start' ? 1 : status === 'found' ? 2 : 3}
          animate={!reduceMotion && (step !== 'done' || busy || status === 'found')}
          loop={status === 'searching'}
        />
        <View className="mb-5 min-w-0 flex-1 rounded-2xl rounded-bl-sm border border-border bg-card px-4 py-3">
          <Text
            accessibilityRole={step === 'done' ? undefined : 'header'}
            accessibilityLiveRegion="polite"
            className="text-base font-medium"
          >
            {line}
          </Text>
        </View>
      </View>
      {step === 'done' ? (
        <View className="flex-row flex-wrap items-center gap-2">
          {answer('start', startLabel(start), t('Change start'))}
          {!!kind &&
            answer(
              'kind',
              t(kinds.find((item) => item.kind === kind)?.label ?? 'Big night'),
              t('Change kind of night'),
              true,
            )}
          <View className="ml-auto">
            <AllOptions onPress={onAllOptions} />
          </View>
        </View>
      ) : (
        <>
          <View className="gap-2">
            {step === 'kind'
              ? kinds.map((item) =>
                  choice(item.kind, t(item.label), item.kind === kind, () => onKind(item.kind)),
                )
              : ROUTE_GUIDE_STARTS.filter((value) => value !== 'last' || continuing).map((value) =>
                  choice(value, startLabel(value), value === start, () => onStart(value)),
                )}
          </View>
          <View className="flex-row items-center gap-2">
            {(step === 'start' || !!kind) && (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                disabled={busy}
                onPress={() => onStep(kind ? 'done' : 'kind')}
              >
                <ChevronLeft size={16} color={colors.mutedForeground} />
                <Text>{t('Back')}</Text>
              </Button>
            )}
            <View className="ml-auto">
              <AllOptions onPress={onAllOptions} />
            </View>
          </View>
        </>
      )}
    </View>
  );
}

function AllOptions({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  return (
    <Button variant="ghost" size="sm" className="min-h-11" onPress={onPress}>
      <SlidersHorizontal size={16} color={colors.mutedForeground} />
      <Text>{t('All options')}</Text>
    </Button>
  );
}
