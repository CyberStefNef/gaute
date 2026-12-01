import React, { useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { BeerSelect } from './beer-select';
import { PlanOptions } from './plan-options';
import { offerBeerId } from '@/lib/beers';
import { proposalBeerOptions } from '@/lib/proposal-beers';
import { Input } from './ui/input';
import type { Catalogue, Offer, Venue } from '@/lib/domain';
import { cityForVenue } from '@/lib/cities';
import { useTranslation } from '@/lib/language';
import { useCatalogueApiBase, useCatalogueData } from '@/lib/catalogue-provider';
import { getPriceCheckInPosition } from '@/lib/location';
import {
  PRICE_PROPOSAL_CONDITIONS,
  validatePriceCheckIn,
  validatePriceProposal,
  type PriceProposalCondition,
} from '@/lib/price-proposals';
import { unsizedPricesForDisplay } from '@/lib/serving-evidence';
import { useNow } from '@/lib/use-now';
import { useAppTheme } from '@/lib/appearance';

const selectBeerTypes = (catalogue: Catalogue) => catalogue.beerTypes ?? [];
/** Common servings first; anything else is typed in millilitres. */
const SIZES = [330, 400, 500];
const CONDITIONS = PRICE_PROPOSAL_CONDITIONS.filter((preset) => preset.value);

type CheckIn = { token: string; expiresAt: number };

/**
 * "A price is wrong" (or "Add the price"): opens a dialog that checks the
 * person in at the bar and sends one price for review. The price is the one
 * prominent field; the listed beer and serving are prefilled.
 */
export function PriceProposal({ venue, offer }: { venue: Venue; offer?: Offer }) {
  const { t, number, locale } = useTranslation();
  const { colors } = useAppTheme();
  const base = useCatalogueApiBase();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [checkIn, setCheckIn] = useState<CheckIn>();
  const types = useCatalogueData(selectBeerTypes);
  const beers = useMemo(() => proposalBeerOptions(types, venue), [types, venue]);
  const listedBeer = offer ? offerBeerId(offer) : null;
  // undefined until the person picks: the listed beer is the usual correction.
  const [pickedBeer, setPickedBeer] = useState<string | null>();
  const beerTypeId =
    pickedBeer !== undefined
      ? pickedBeer
      : listedBeer && beers.some((beer) => beer.id === listedBeer)
        ? listedBeer
        : null;
  const [beerSelectOpen, setBeerSelectOpen] = useState(false);
  const [ml, setMl] = useState(String(offer?.ml ?? 500));
  const [customSize, setCustomSize] = useState(!!offer && !SIZES.includes(offer.ml));
  const [price, setPrice] = useState('');
  const [condition, setCondition] = useState<PriceProposalCondition>('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const validCheckIn = checkIn && checkIn.expiresAt > now.getTime();
  const currency = cityForVenue(venue).currency;
  const hasPrice = !!offer || unsizedPricesForDisplay(venue).length > 0;
  // Rounded down: `now` ticks once a minute, so it can lag behind the clock.
  const minutesLeft = checkIn
    ? Math.max(1, Math.floor((checkIn.expiresAt - now.getTime()) / 60_000))
    : 0;
  const format = number ?? String;
  const litres = (value: number) =>
    `${(value / 1000).toLocaleString(locale, { maximumFractionDigits: 2 })} L`;

  async function post(action: string, body: unknown) {
    let response: Response;
    try {
      response = await fetch(
        `${base}/api/price-proposals/${encodeURIComponent(venue.id)}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20000),
        },
      );
    } catch {
      throw Error('Could not connect. Your draft is still here. Try again.');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw Error(
        (response.status === 400 || response.status === 429) && typeof data.error === 'string'
          ? data.error
          : 'Could not connect. Your draft is still here. Try again.',
      );
    }
    return response.json();
  }
  async function act(submit: boolean) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      if (!submit) {
        const position = await getPriceCheckInPosition();
        validatePriceCheckIn(venue, position);
        setCheckIn(await post('check-in', { position }));
      } else {
        if (!checkIn || checkIn.expiresAt <= Date.now()) {
          setCheckIn(undefined);
          throw Error('Check in at the bar again to propose a price.');
        }
        const proposal = validatePriceProposal({
          ...(beerTypeId ? { beerTypeId } : {}),
          ml: Number(ml.replace(',', '.')),
          price: Number(price.replace(',', '.')),
          condition,
        });
        await post('submit', { token: checkIn.token, proposal });
        setSent(true);
        setCheckIn(undefined);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not connect. Your draft is still here. Try again.',
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function start() {
    setOpen(true);
    if (!validCheckIn) void act(false);
  }
  function close() {
    setOpen(false);
    setBeerSelectOpen(false);
    // A sent price starts the next correction from a fresh check-in.
    if (sent) {
      setSent(false);
      setPrice('');
      setCondition('');
    }
  }

  // Selected chips use the primary outline and text, which read in both themes.
  const chip = (selected: boolean) =>
    `min-h-11 min-w-16 rounded-full px-4 ${selected ? 'border-2 border-primary bg-primary/10' : ''}`;
  const chipText = (selected: boolean) => (selected ? 'font-semibold text-primary' : '');
  const beerName = beerTypeId
    ? (beers.find((option) => option.id === beerTypeId)?.name ?? t('Selected beer'))
    : t('Beer not specified');

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        accessibilityState={{ expanded: open }}
        onPress={start}
      >
        <Text>{t(hasPrice ? 'A price is wrong' : 'Add the price')}</Text>
      </Button>
      {open && (
        <PlanOptions title={t(sent ? 'Sent for review' : 'What does it cost?')} close={close}>
          {sent ? (
            <View className="items-center gap-3 px-2 pb-2 pt-4">
              <Icon as={CircleCheck} size={40} className="text-primary" />
              <Text accessibilityLiveRegion="polite" className="text-center text-base">
                {t('Prices are checked before the listing changes.')}
              </Text>
              <Button className="mt-2 self-stretch" onPress={close}>
                <Text>{t('Done')}</Text>
              </Button>
            </View>
          ) : (
            <View className="gap-5 px-2 pb-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t('Beer')}: ${beerName}`}
                accessibilityHint={t('Choose beer')}
                disabled={busy}
                onPress={() => setBeerSelectOpen(true)}
                className="min-h-14 flex-row items-center gap-3 border-b border-border pb-3"
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="text-lg font-semibold" numberOfLines={2}>
                    {beerName}
                  </Text>
                  {offer && beerTypeId && beerTypeId === listedBeer ? (
                    <Text className="text-sm text-muted-foreground">
                      {t('Listed at %{price} for %{size}', {
                        price: `${format(offer.price)} ${offer.currency || currency}`,
                        size: litres(offer.ml),
                      })}
                    </Text>
                  ) : null}
                </View>
                <Icon as={ChevronRight} size={20} className="text-muted-foreground" />
              </Pressable>

              <View className="flex-row items-center gap-3 rounded-2xl border-2 border-primary/40 bg-card px-4">
                <Input
                  accessibilityLabel={`${t('Price')} (${currency})`}
                  placeholder="0"
                  placeholderTextColor={`${colors.mutedForeground}66`}
                  cursorColor={colors.primary}
                  selectionColor={colors.primary}
                  value={price}
                  onChangeText={setPrice}
                  keyboardType="decimal-pad"
                  maxLength={8}
                  editable={!busy}
                  className="h-20 flex-1 border-0 bg-transparent px-0 text-5xl leading-tight font-semibold shadow-none dark:bg-transparent"
                />
                <Text className="text-2xl font-medium text-muted-foreground">{currency}</Text>
              </View>

              <View className="gap-2">
                <Text className="text-sm font-medium">{t('Size')}</Text>
                <View
                  role="radiogroup"
                  accessibilityLabel={t('Size')}
                  className="flex-row flex-wrap gap-2"
                >
                  {SIZES.map((size) => {
                    const selected = !customSize && Number(ml) === size;
                    return (
                      <Button
                        key={size}
                        role="radio"
                        variant="outline"
                        size="sm"
                        accessibilityState={{ checked: selected }}
                        className={chip(selected)}
                        disabled={busy}
                        onPress={() => {
                          setCustomSize(false);
                          setMl(String(size));
                        }}
                      >
                        <Text className={chipText(selected)}>{litres(size)}</Text>
                      </Button>
                    );
                  })}
                  <Button
                    role="radio"
                    variant="outline"
                    size="sm"
                    accessibilityState={{ checked: customSize }}
                    className={chip(customSize)}
                    disabled={busy}
                    onPress={() => setCustomSize(true)}
                  >
                    <Text className={chipText(customSize)}>{t('Other')}</Text>
                  </Button>
                </View>
                {customSize && (
                  <Input
                    accessibilityLabel={t('Serving size (ml)')}
                    placeholder={t('Serving size (ml)')}
                    value={ml}
                    onChangeText={setMl}
                    keyboardType="number-pad"
                    maxLength={4}
                    editable={!busy}
                  />
                )}
              </View>

              <View className="gap-2">
                <Text className="text-sm font-medium">{t('Which price is this?')}</Text>
                <View
                  role="radiogroup"
                  accessibilityLabel={t('Which price is this?')}
                  className="flex-row flex-wrap gap-2"
                >
                  {CONDITIONS.map((preset) => {
                    const selected = condition === preset.value;
                    return (
                      <Button
                        key={preset.value}
                        role="radio"
                        variant="outline"
                        size="sm"
                        accessibilityState={{ checked: selected }}
                        className={chip(selected)}
                        disabled={busy}
                        onPress={() => setCondition(selected ? '' : preset.value)}
                      >
                        <Text className={chipText(selected)}>{t(preset.label)}</Text>
                      </Button>
                    );
                  })}
                </View>
              </View>

              <View className="gap-2">
                {!!error && (
                  <Text accessibilityRole="alert" className="text-sm text-destructive">
                    {t(error)}
                  </Text>
                )}
                {validCheckIn ? (
                  <Button size="lg" disabled={busy || !ml || !price} onPress={() => void act(true)}>
                    <Text>{t(busy ? 'Sending…' : 'Send for review')}</Text>
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    variant={busy ? 'outline' : 'default'}
                    disabled={busy}
                    onPress={() => void act(false)}
                  >
                    <Text>{t(busy ? 'Checking your location…' : 'Check in at the bar')}</Text>
                  </Button>
                )}
                <Text
                  accessibilityLiveRegion="polite"
                  className="text-center text-xs text-muted-foreground"
                >
                  {validCheckIn
                    ? t('Checked in at the bar. Send within %{minutes} min.', {
                        minutes: minutesLeft,
                      })
                    : t('You need to be at the bar. Your location is not stored.')}
                </Text>
              </View>
            </View>
          )}
          {beerSelectOpen && (
            <BeerSelect
              options={beers}
              value={beerTypeId}
              emptyLabel="Beer not specified"
              backLabel="Back to the price"
              onSelect={(id) => {
                setPickedBeer(id);
                setBeerSelectOpen(false);
              }}
              onClose={() => setBeerSelectOpen(false)}
            />
          )}
        </PlanOptions>
      )}
    </>
  );
}
