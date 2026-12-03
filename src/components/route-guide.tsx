import { useEffect, type ReactNode } from 'react';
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
  ROUTE_GUIDE_DONE,
  ROUTE_GUIDE_KM,
  ROUTE_GUIDE_START_LABELS,
  ROUTE_GUIDE_STARTS,
  ROUTE_GUIDE_STOPS,
  type RouteGuideAnswers,
} from '@/lib/route-guide';
import { GauteAnimatedSprite } from './gaute-animated-sprite';

const QUESTIONS = ['Where should we start?', 'How many bars?', 'How far will you walk?'];

/**
 * Gaute asks three questions and keeps the answers above the route. Every other
 * planner setting stays one tap away under All options.
 */
export function RouteGuide({
  answers,
  step,
  answered,
  status,
  message,
  onAnswer,
  onStep,
  onAllOptions,
}: {
  answers: RouteGuideAnswers;
  /** 0–2 asks a question; ROUTE_GUIDE_DONE shows the answers. */
  step: number;
  /** Every question has an answer, from this visit or the last one. */
  answered: boolean;
  status: 'ready' | 'returning' | 'locating' | 'searching' | 'found';
  /** A translated problem to say instead of the usual line. */
  message?: string;
  onAnswer: (answer: Partial<RouteGuideAnswers>) => void;
  onStep: (step: number) => void;
  onAllOptions: () => void;
}) {
  const { t, number } = useTranslation();
  const { colors } = useAppTheme();
  const gaute = useGaute();
  const reduceMotion = useReducedMotion();
  // One Gaute at a time: the roaming companion waits while he talks here.
  useEffect(() => {
    gaute.setSpeaking(true);
    return () => gaute.setSpeaking(false);
  }, [gaute]);
  const asking = step < ROUTE_GUIDE_DONE;
  const busy = status === 'locating' || status === 'searching';
  const line =
    status === 'locating'
      ? t('Finding you…')
      : message ||
        (asking
          ? t(QUESTIONS[step])
          : status === 'searching'
            ? t('Looking for cheap beer…')
            : status === 'found'
              ? t('Here is the cheapest route I found.')
              : status === 'returning'
                ? t('Same as last time?')
                : t('Ready when you are.'));
  const km = (value: number) => number(value) + ' km';
  const choice = (
    key: string,
    label: string,
    selected: boolean,
    answer: () => void,
    wide = false,
  ) => (
    <Button
      key={key}
      variant={selected ? 'default' : 'outline'}
      className={wide ? 'min-h-12' : 'min-h-12 flex-1 px-1'}
      disabled={busy}
      accessibilityState={{ selected, disabled: busy }}
      onPress={answer}
    >
      <Text className="text-base">{label}</Text>
    </Button>
  );
  const summary = (index: number, label: string, change: string): ReactNode => (
    <Button
      key={index}
      variant="secondary"
      size="sm"
      className="min-h-11"
      disabled={busy}
      accessibilityLabel={change + ': ' + label}
      onPress={() => onStep(index)}
    >
      <Text>{label}</Text>
    </Button>
  );
  return (
    <View className="gap-3">
      <View className="flex-row items-end gap-2">
        <GauteAnimatedSprite
          mode={status === 'searching' ? 'walk' : status === 'found' ? 'balance' : 'wave'}
          facing={1}
          spriteSize={64}
          animationId={asking ? step : status === 'found' ? 4 : status === 'searching' ? 5 : 6}
          animate={!reduceMotion && (asking || busy || status === 'found')}
          loop={status === 'searching'}
        />
        <View className="mb-5 min-w-0 flex-1 rounded-2xl rounded-bl-sm border border-border bg-card px-4 py-3">
          <Text
            accessibilityRole={asking ? 'header' : undefined}
            accessibilityLiveRegion="polite"
            className="text-base font-medium"
          >
            {line}
          </Text>
        </View>
      </View>
      {asking ? (
        <>
          {step === 0 ? (
            <View className="gap-2">
              {ROUTE_GUIDE_STARTS.map((start) =>
                choice(
                  start,
                  t(ROUTE_GUIDE_START_LABELS[start]),
                  answered && answers.start === start,
                  () => onAnswer({ start }),
                  true,
                ),
              )}
            </View>
          ) : (
            <View className="flex-row gap-2">
              {step === 1
                ? ROUTE_GUIDE_STOPS.map((stops) =>
                    choice(String(stops), number(stops), answers.stops === stops, () =>
                      onAnswer({ stops }),
                    ),
                  )
                : ROUTE_GUIDE_KM.map((value) =>
                    choice(String(value), km(value), answers.km === value, () =>
                      onAnswer({ km: value }),
                    ),
                  )}
            </View>
          )}
          <View className="flex-row items-center gap-2">
            {(step > 0 || answered) && (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                disabled={busy}
                onPress={() => onStep(answered ? ROUTE_GUIDE_DONE : step - 1)}
              >
                <ChevronLeft size={16} color={colors.mutedForeground} />
                <Text>{t('Back')}</Text>
              </Button>
            )}
            {!answered && (
              <Text className="px-2 text-sm text-muted-foreground">
                {t('%{step} of %{total}', { step: step + 1, total: QUESTIONS.length })}
              </Text>
            )}
            <View className="ml-auto">
              <AllOptions onPress={onAllOptions} />
            </View>
          </View>
        </>
      ) : (
        <View className="flex-row flex-wrap items-center gap-2">
          {summary(0, t(ROUTE_GUIDE_START_LABELS[answers.start]), t('Change start'))}
          {summary(1, t('barCount', { count: answers.stops }), t('Change number of bars'))}
          {summary(2, km(answers.km), t('Change walking distance'))}
          <View className="ml-auto">
            <AllOptions onPress={onAllOptions} />
          </View>
        </View>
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
