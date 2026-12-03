import { Fragment, useEffect } from 'react';
import { View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import type { LucideIcon } from 'lucide-react-native';
import Beer from 'lucide-react-native/icons/beer';
import Check from 'lucide-react-native/icons/check';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Landmark from 'lucide-react-native/icons/landmark';
import MapIcon from 'lucide-react-native/icons/map';
import MapPin from 'lucide-react-native/icons/map-pin';
import Navigation from 'lucide-react-native/icons/navigation';
import PartyPopper from 'lucide-react-native/icons/party-popper';
import Route from 'lucide-react-native/icons/route';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { useGaute } from '@/lib/gaute-context';
import { useTranslation } from '@/lib/language';
import { cn } from '@/lib/utils';
import {
  ROUTE_GUIDE_START_LABELS,
  ROUTE_GUIDE_STARTS,
  routeGuideKinds,
  type RouteGuideKind,
  type RouteGuideStart,
  type RouteGuideStep,
} from '@/lib/route-guide';
import { GauteAnimatedSprite } from './gaute-animated-sprite';

const KIND_ICONS: Record<RouteGuideKind, LucideIcon> = { one: Beer, few: Route, big: PartyPopper };
const START_ICONS: Record<RouteGuideStart, LucideIcon> = {
  last: MapPin,
  me: Navigation,
  centre: Landmark,
  any: MapIcon,
};

/**
 * Gaute asks what kind of night it is on a page of its own, then stands beside
 * his suggestion and says what it is. Every planner setting is under All options.
 */
export function RouteGuide({
  step,
  kind,
  start,
  lastStop,
  status,
  title,
  detail,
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
  /** What Gaute says about the suggestion on screen, and the line under it. */
  title?: string;
  detail?: string;
  /** A translated problem to say instead of the usual line. */
  message?: string;
  onKind: (kind: RouteGuideKind) => void;
  onStart: (start: RouteGuideStart) => void;
  onStep: (step: RouteGuideStep) => void;
  onAllOptions: () => void;
}) {
  const { t } = useTranslation();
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
  const sprite = (size: number) => (
    <GauteAnimatedSprite
      mode={status === 'searching' ? 'walk' : status === 'found' ? 'balance' : 'wave'}
      facing={1}
      spriteSize={size}
      animationId={step === 'kind' ? 0 : step === 'start' ? 1 : status === 'found' ? 2 : 3}
      animate={!reduceMotion && (step !== 'done' || busy || status === 'found')}
      loop={status === 'searching'}
    />
  );
  if (step === 'done') {
    const said =
      status === 'locating'
        ? t('Finding you…')
        : status === 'searching'
          ? t('Looking for cheap beer…')
          : message || (status === 'found' && title) || t('Ready when you are.');
    const premise = (target: RouteGuideStep, label: string, change: string, pin = false) => (
      <Button
        variant="secondary"
        size="sm"
        className={cn('min-h-9 rounded-full py-1.5 pl-3 pr-2.5', pin && 'min-w-0 shrink')}
        hitSlop={4}
        disabled={busy}
        accessibilityLabel={change + ': ' + label}
        onPress={() => onStep(target)}
      >
        {pin && <Icon as={MapPin} size={14} className="text-secondary-foreground" />}
        <Text numberOfLines={1} className={pin ? 'shrink' : undefined}>
          {label}
        </Text>
        <Icon as={ChevronDown} size={14} className="text-secondary-foreground" />
      </Button>
    );
    return (
      <View className="gap-3">
        <View className="flex-row items-center gap-3">
          {sprite(56)}
          <View className="min-w-0 flex-1 gap-0.5">
            <Text accessibilityLiveRegion="polite" className="text-lg font-semibold leading-6">
              {said}
            </Text>
            {status === 'found' && !message && !!detail && (
              <Text className="text-sm text-muted-foreground">{detail}</Text>
            )}
          </View>
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2"
            accessibilityLabel={t('All options')}
            onPress={onAllOptions}
          >
            <Icon as={SlidersHorizontal} size={18} className="text-muted-foreground" />
          </Button>
        </View>
        <View className="flex-row gap-2">
          {premise('start', startLabel(start), t('Change start'), true)}
          {!!kind &&
            premise(
              'kind',
              t(kinds.find((item) => item.kind === kind)?.label ?? 'Big night'),
              t('Change kind of night'),
            )}
        </View>
      </View>
    );
  }
  const question =
    status === 'locating'
      ? t('Finding you…')
      : message ||
        (step === 'start'
          ? t('Where should we start?')
          : t(continuing ? 'Where next?' : 'What kind of night?'));
  const answers =
    step === 'kind'
      ? nightAnswers(continuing, t, onKind)
      : ROUTE_GUIDE_STARTS.filter((value) => value !== 'last' || continuing).map((value) => ({
          key: value,
          label: startLabel(value),
          icon: START_ICONS[value],
          selected: value === start,
          answer: () => onStart(value),
        }));
  return (
    <View className="w-full max-w-md items-center gap-6 self-center">
      <View className="items-center gap-2">
        {sprite(112)}
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          className="text-center text-2xl font-semibold"
        >
          {question}
        </Text>
        {step === 'kind' && (
          <Button
            variant="ghost"
            size="sm"
            className="max-w-full rounded-full"
            disabled={busy}
            accessibilityLabel={t('Change start') + ': ' + startLabel(start)}
            onPress={() => onStep('start')}
          >
            <Icon as={MapPin} size={15} className="text-muted-foreground" />
            <Text numberOfLines={1} className="text-muted-foreground">
              {startLabel(start)}
            </Text>
            <Icon as={ChevronDown} size={15} className="text-muted-foreground" />
          </Button>
        )}
      </View>
      <GuideAnswers answers={answers} disabled={busy} />
      {step === 'start' || kind ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onPress={() => onStep(kind ? 'done' : 'kind')}
        >
          <Text className="text-muted-foreground">{t('Back')}</Text>
        </Button>
      ) : (
        <Button variant="ghost" size="sm" onPress={onAllOptions}>
          <Icon as={SlidersHorizontal} size={16} className="text-muted-foreground" />
          <Text className="text-muted-foreground">{t('All options')}</Text>
        </Button>
      )}
    </View>
  );
}

type GuideAnswer = {
  key: string;
  label: string;
  icon: LucideIcon;
  selected: boolean;
  answer: () => void;
};

/** The kinds of night as answers, for the planner and for an empty Tonight. */
export function nightAnswers(
  continuing: boolean,
  t: (key: string) => string,
  onKind: (kind: RouteGuideKind) => void,
): GuideAnswer[] {
  return routeGuideKinds(continuing).map((item) => ({
    key: item.kind,
    label: t(item.label),
    icon: KIND_ICONS[item.kind],
    selected: false,
    answer: () => onKind(item.kind),
  }));
}

/** One tappable row per answer; nothing to type and nothing to read first. */
export function GuideAnswers({
  answers,
  disabled,
}: {
  answers: GuideAnswer[];
  disabled?: boolean;
}) {
  return (
    <Card className="w-full gap-0 overflow-hidden p-0">
      {answers.map((item, index) => (
        <Fragment key={item.key}>
          {index > 0 && <Separator />}
          <Button
            variant="ghost"
            className="min-h-16 justify-start gap-3 rounded-none px-4"
            disabled={disabled}
            accessibilityState={{ selected: item.selected, disabled: !!disabled }}
            onPress={item.answer}
          >
            <View className="h-10 w-10 items-center justify-center rounded-full bg-secondary">
              <Icon as={item.icon} size={20} className="text-primary" />
            </View>
            <Text numberOfLines={1} className="min-w-0 flex-1 text-left text-base font-medium">
              {item.label}
            </Text>
            <Icon
              as={item.selected ? Check : ChevronRight}
              size={18}
              className={item.selected ? 'text-primary' : 'text-muted-foreground'}
            />
          </Button>
        </Fragment>
      ))}
    </Card>
  );
}
