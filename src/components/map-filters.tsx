import { useNow } from '@/lib/use-now';
import { useState } from 'react';
import { Modal, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import { BeerSelect } from './beer-select';
import type { BeerOption } from '@/lib/beers';
import X from 'lucide-react-native/icons/x';
import { Screen, ScreenScroll } from './screen';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Text } from './ui/text';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import { Separator } from './ui/separator';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import {
  budgetPresets,
  DEFAULT_MAP_FILTERS,
  filterOfferDate,
  parseFilterTime,
  type MapFilterValues,
} from '@/lib/map-filters';

export function MapFilters({
  value,
  currency,
  timeZone,
  beers,
  onApply,
  onClose,
}: {
  value: MapFilterValues;
  currency: string;
  timeZone: string;
  beers: BeerOption[];
  onApply: (value: MapFilterValues) => void;
  onClose: () => void;
}) {
  const { t, number } = useTranslation();
  const { colors } = useAppTheme();
  const [draft, setDraft] = useState(value);
  const [beerSelectOpen, setBeerSelectOpen] = useState(false);
  const now = useNow();
  const [customTime, setCustomTime] = useState(value.time === 'now' ? '' : value.time);
  const [timeTouched, setTimeTouched] = useState(false);
  const [choosingTime, setChoosingTime] = useState(value.time !== 'now');
  const budgetCurrency = draft.budget?.currency || currency;
  const time = choosingTime ? parseFilterTime(customTime) : 'now';
  const validTime = !!time && !!filterOfferDate(time, now, timeZone);
  const timeError = choosingTime && timeTouched && !validTime;
  function reset() {
    setDraft(DEFAULT_MAP_FILTERS);
    setChoosingTime(false);
    setCustomTime('');
    setTimeTouched(false);
  }
  function apply() {
    setTimeTouched(true);
    if (time && validTime) onApply({ ...draft, time });
  }
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <SafeAreaProvider>
        <Screen>
          <View className="border-b border-border bg-card">
            <View className="w-full max-w-xl flex-row items-center justify-between self-center px-5 py-3">
              <Text accessibilityRole="header" className="text-xl font-semibold">
                {t('Filters')}
              </Text>
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel={t('Close filters')}
                onPress={onClose}
              >
                <X size={22} color={colors.primary} />
              </Button>
            </View>
          </View>
          <ScreenScroll contentContainerStyle={{ maxWidth: 576 }}>
            <View className="gap-6">
              <View className="gap-3">
                <Text className="text-base font-semibold">{t('Beer')}</Text>
                <Button
                  variant="outline"
                  accessibilityLabel={t('Choose beer')}
                  accessibilityState={{ expanded: beerSelectOpen }}
                  className="justify-between"
                  onPress={() => setBeerSelectOpen(true)}
                >
                  <Text className="min-w-0 flex-1 text-left" numberOfLines={2}>
                    {draft.beerId
                      ? beers.find((beer) => beer.id === draft.beerId)?.name || t('Selected beer')
                      : t('Any beer')}
                  </Text>
                  <ChevronDown size={19} color={colors.primary} />
                </Button>
              </View>
              <Separator />
              <View className="gap-3">
                <View className="gap-1">
                  <Text className="text-base font-semibold">
                    {t('Budget')} · {budgetCurrency}
                  </Text>
                  <Text className="text-sm leading-5 text-muted-foreground">
                    {t('Maximum price per 0.5 L, so different glass sizes compare fairly.')}
                  </Text>
                </View>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  value={String(draft.budget?.amount ?? 'any')}
                  accessibilityLabel={t('Budget per 0.5 L')}
                  className="w-full"
                  onValueChange={(next) => {
                    if (next)
                      setDraft({
                        ...draft,
                        budget:
                          next === 'any'
                            ? null
                            : { amount: Number(next), currency: budgetCurrency },
                      });
                  }}
                >
                  <ToggleGroupItem value="any" isFirst className="min-h-12 flex-1 px-2">
                    <Text>{t('No limit')}</Text>
                  </ToggleGroupItem>
                  {budgetPresets(budgetCurrency).map((amount, index) => (
                    <ToggleGroupItem
                      key={amount}
                      value={String(amount)}
                      isLast={index === 2}
                      accessibilityLabel={t('Up to %{amount} %{currency}', {
                        amount: number(amount),
                        currency: budgetCurrency,
                      })}
                      className="min-h-12 flex-1 px-2"
                    >
                      <Text>≤ {number(amount)}</Text>
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </View>
              <Separator />
              <View className="gap-3">
                <View className="gap-1">
                  <Text className="text-base font-semibold">{t('When')}</Text>
                  <Text className="text-sm leading-5 text-muted-foreground">
                    {t('Check prices for today, in the bar’s local time.')}
                  </Text>
                </View>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  value={choosingTime ? 'choose' : 'now'}
                  accessibilityLabel={t('Price time')}
                  onValueChange={(next) => {
                    if (next) setChoosingTime(next === 'choose');
                  }}
                  className="w-full"
                >
                  <ToggleGroupItem value="now" isFirst className="min-h-12 flex-1">
                    <Text>{t('Now')}</Text>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="choose" isLast className="min-h-12 flex-1">
                    <Text>{t('Choose time')}</Text>
                  </ToggleGroupItem>
                </ToggleGroup>
                {choosingTime && (
                  <View className="gap-2">
                    <Label htmlFor="filter-time">{t('Time today')}</Label>
                    <Input
                      nativeID="filter-time"
                      accessibilityLabel={t('Time today')}
                      value={customTime}
                      onChangeText={(next) => {
                        setCustomTime(next);
                        setTimeTouched(false);
                      }}
                      placeholder="HH:MM"
                      maxLength={5}
                      autoCorrect={false}
                      autoCapitalize="none"
                      returnKeyType="done"
                      onBlur={() => {
                        setTimeTouched(true);
                        const parsed = parseFilterTime(customTime);
                        if (parsed) setCustomTime(parsed);
                      }}
                      onSubmitEditing={apply}
                    />
                    <Text className="text-xs text-muted-foreground">
                      {t('24-hour time, e.g. 18:30.')}
                    </Text>
                    {timeError && (
                      <Text accessibilityRole="alert" className="text-sm text-destructive">
                        {t('Enter a valid time for today, e.g. 18:30.')}
                      </Text>
                    )}
                  </View>
                )}
              </View>
              <Separator />
              <View className="gap-3">
                <Text className="text-base font-semibold">{t('Deals')}</Text>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  value={draft.regular ? 'standard' : 'all'}
                  accessibilityLabel={t('Deal preference')}
                  onValueChange={(next) => {
                    if (next) setDraft({ ...draft, regular: next === 'standard' });
                  }}
                  className="w-full"
                >
                  <ToggleGroupItem value="all" isFirst className="min-h-12 flex-1 px-2">
                    <Text>{t('Include deals')}</Text>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="standard" isLast className="min-h-12 flex-1 px-2">
                    <Text>{t('Standard prices')}</Text>
                  </ToggleGroupItem>
                </ToggleGroup>
                <Text className="text-sm leading-5 text-muted-foreground">
                  {t(
                    draft.regular
                      ? 'Skip happy hour and other time-limited prices.'
                      : 'Include happy hour offers valid at your selected time.',
                  )}
                </Text>
              </View>
            </View>
          </ScreenScroll>
          <View className="border-t border-border bg-card">
            <View className="w-full max-w-xl flex-row gap-3 self-center px-5 py-3">
              <Button variant="outline" onPress={reset}>
                <Text>{t('Reset')}</Text>
              </Button>
              <Button className="flex-1" disabled={!validTime} onPress={apply}>
                <Text>{t('Show results')}</Text>
              </Button>
            </View>
          </View>
          {beerSelectOpen && (
            <BeerSelect
              options={beers}
              value={draft.beerId}
              onSelect={(beerId) => {
                setDraft({ ...draft, beerId });
                setBeerSelectOpen(false);
              }}
              onClose={() => setBeerSelectOpen(false)}
            />
          )}
        </Screen>
      </SafeAreaProvider>
    </Modal>
  );
}
