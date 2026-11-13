import { useShallow } from 'zustand/react/shallow';
import { useCurrency } from '@/lib/currency-context';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React from 'react';
import { useCompanionWorldInvalidation } from '@gaute/companion-engine/react-native';
import { View, Pressable } from 'react-native';
import { useAppNavigation } from '@/lib/use-app-navigation';
import Plus from 'lucide-react-native/icons/plus';
import Check from 'lucide-react-native/icons/check';
import X from 'lucide-react-native/icons/x';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';
import { useStore } from '@/lib/store';
import { offerTermsLabel } from '@/lib/offer-terms';
import { perHalf, type Venue, type Offer } from '@/lib/domain';
import { cityForVenue } from '@/lib/cities';
import { useGauteSpot } from './gaute-spot';
import { priceLabel, comparisonPriceLabel, priceAccessibilityLabel } from '@/lib/price-estimates';
import { historicalPriceDate } from '@/lib/price-display';
import { PriceEstimateNote } from './price-estimate-note';
import { PriceSourceNote } from './price-source-note';
import { VenueAccessNote } from './venue-access-note';

export function VenueCard({
  venue,
  offer,
  compact = false,
  distance,
  distanceApproximate = false,
  onDismiss,
  comparisonEligible = true,
}: {
  venue: Venue;
  offer: Offer;
  compact?: boolean;
  distance?: number;
  distanceApproximate?: boolean;
  onDismiss?: () => void;
  comparisonEligible?: boolean;
}) {
  const appNavigation = useAppNavigation();
  const { t, number: money, locale } = useTranslation();
  const { format } = useCurrency();
  const { colors } = useAppTheme();
  const { add, readonly, ready } = useStore(
    useShallow((state) => ({
      add: state.add,
      readonly: state.readonly,
      ready: state.ready,
    })),
  );
  const spot = useGauteSpot(
    venue.name,
    () => appNavigation.open({ pathname: '/venue/[id]', params: { id: venue.id } }),
    'list',
  );
  const count = useStore((state) => state.plan.filter((item) => item.venueId === venue.id).length);
  const condition = offerTermsLabel(offer.condition, t, locale);
  const city = cityForVenue(venue);
  // Match the map chip: always the normalised half-litre, marked when it is not comparable.
  const priceUnit = t('per 0.5 L');
  const priceText = comparisonPriceLabel(
    offer,
    format(perHalf(offer), offer.currency || city.currency),
    comparisonEligible,
  );
  const servingPrice = priceLabel(offer, format(offer.price, offer.currency || city.currency));
  const servingUnit = money(offer.ml / 1000) + ' L';
  const historicalYear = comparisonEligible ? undefined : historicalPriceDate(offer)?.slice(0, 4);
  const notComparableNote = historicalYear
    ? t('* Price from %{year}, not confirmed today. Not included in price comparisons.', {
        year: historicalYear,
      })
    : t('* Not valid right now or not confirmed. Not included in price comparisons.');
  const showDetails = () =>
    appNavigation.open({ pathname: '/venue/[id]', params: { id: venue.id, offer: offer.id } });
  const priceSpot = useGauteSpot(
    priceAccessibilityLabel(offer, priceText, t('Estimated price'), t('Estimated serving size')) +
      ' · ' +
      priceUnit,
    showDetails,
    'list',
  );
  const pillSpot = useGauteSpot(
    `${priceAccessibilityLabel(offer, servingPrice, t('Estimated price'), t('Estimated serving size'))} · ${servingUnit}`,
    showDetails,
    'list',
  );
  const addSpot = useGauteSpot(
    count
      ? t('%{bar} is in Tonight', { bar: venue.name })
      : t('Add %{bar} to Tonight', { bar: venue.name }),
    ready && !count && !readonly ? () => add(venue, offer) : undefined,
    'list',
  );
  const invalidateWorld = useCompanionWorldInvalidation();
  // FlashList reuses this mounted card for different bars. Surface hooks above
  // commit their new labels/actions first, then discard any old inspection.
  React.useEffect(() => {
    invalidateWorld?.();
  }, [invalidateWorld, venue, offer, count]);
  if (compact)
    return (
      <Pressable accessible={false} onPress={showDetails} className="rounded-xl active:opacity-70">
        <Card testID={'venue-card-' + venue.id} className="gap-0 p-3">
          <View className="flex-row items-start gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Details for ') + venue.name}
              className="min-h-11 min-w-0 flex-1 justify-center"
              onPress={(event) => {
                event.stopPropagation();
                showDetails();
              }}
            >
              <View className="flex-row items-center gap-1">
                <Text
                  numberOfLines={2}
                  className="min-w-0 flex-1 text-base font-semibold leading-5"
                >
                  {venue.name}
                </Text>
              </View>
            </Pressable>
            {onDismiss && (
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel={t('Close')}
                onPress={(event) => {
                  event.stopPropagation();
                  onDismiss();
                }}
              >
                <X size={19} color={colors.mutedForeground} />
              </Button>
            )}
          </View>
          <View className="flex-row items-center gap-3">
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="text-sm text-muted-foreground">
                {offer.beer}
              </Text>
              {offer.ml !== 500 && (
                <Text className="text-xs text-muted-foreground">
                  {servingPrice} · {servingUnit}
                </Text>
              )}
              {distance !== undefined && (
                <Text className="text-xs text-muted-foreground">
                  {distanceApproximate && t('About ')}
                  {distance < 1
                    ? Math.round(distance * 1000) + t(' m away')
                    : money(distance) + t(' km away')}
                </Text>
              )}
            </View>
            <View className="items-end">
              <Text className="text-xl font-bold text-primary">{priceText}</Text>
              <Text className="text-xs text-muted-foreground">{priceUnit}</Text>
              <PriceEstimateNote offer={offer} currency={city.currency} />
              {!comparisonEligible && (
                <Text className="text-xs text-muted-foreground">
                  {t('Check access and availability')}
                </Text>
              )}
            </View>
            {!readonly &&
              (count ? (
                <View
                  className="h-11 w-11 items-center justify-center"
                  accessibilityLabel={t('%{bar} is in Tonight', { bar: venue.name })}
                >
                  <Check size={20} color={colors.mutedForeground} />
                </View>
              ) : (
                <Button
                  size="icon"
                  accessibilityLabel={t('Add %{bar} to Tonight', { bar: venue.name })}
                  disabled={!ready}
                  onPress={(event) => {
                    event.stopPropagation();
                    add(venue, offer);
                  }}
                >
                  <Plus size={20} color={colors.primaryForeground} />
                </Button>
              ))}
          </View>
          {!!condition && <Text className="mt-1 text-xs text-muted-foreground">{condition}</Text>}
          <PriceSourceNote offer={offer} />
          <VenueAccessNote venue={venue} />
          {!comparisonEligible && (
            <Text className="mt-1 text-xs text-muted-foreground">{notComparableNote}</Text>
          )}
        </Card>
      </Pressable>
    );
  return (
    <Pressable accessible={false} onPress={showDetails} className="rounded-xl active:opacity-70">
      <Card ref={spot} collapsable={false} testID={'venue-card-' + venue.id} className="gap-0 py-0">
        <CardContent className="p-3">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Details for ') + venue.name}
            onPress={(event) => {
              event.stopPropagation();
              showDetails();
            }}
            className="flex-row items-start gap-4 rounded-lg active:opacity-70"
          >
            <View className="min-w-0 flex-1">
              <View className="flex-row items-center gap-1">
                <Text className="min-w-0 flex-1 text-base font-semibold leading-5">
                  {venue.name}
                </Text>
              </View>
              <VenueAccessNote venue={venue} />
              <Text className="mt-1 text-sm text-muted-foreground">{offer.beer}</Text>
              {!!venue.address && (
                <Text className="mt-1 text-xs leading-5 text-muted-foreground">
                  {venue.address} · {t(city.name)}
                </Text>
              )}
            </View>
            <View ref={priceSpot} collapsable={false} className="shrink-0 items-end">
              <Text className="text-2xl font-bold tracking-tight text-primary">{priceText}</Text>
              <Text className="text-xs text-muted-foreground">{priceUnit}</Text>
              <PriceEstimateNote offer={offer} currency={city.currency} />
              {!comparisonEligible && (
                <Text className="text-xs text-muted-foreground">
                  {t('Check access and availability')}
                </Text>
              )}
            </View>
          </Pressable>
          {!!condition && (
            <Text className="mt-2 text-sm font-medium text-foreground">{condition}</Text>
          )}
          <View className="mt-2 flex-row items-center gap-2">
            <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
              <View ref={pillSpot} collapsable={false}>
                {/* A 0.5 L serving is already the price above; only another size adds news. */}
                {offer.ml !== 500 && (
                  <Text className="text-xs text-muted-foreground">
                    {`${servingPrice} · ${servingUnit}`}
                  </Text>
                )}
              </View>
              {distance !== undefined && (
                <Text className="text-xs text-muted-foreground">
                  {distanceApproximate && t('About ')}
                  {distance < 1
                    ? Math.round(distance * 1000) + t(' m away')
                    : money(distance) + t(' km away')}
                </Text>
              )}
            </View>
            {!readonly && (
              <View ref={addSpot} collapsable={false}>
                {count ? (
                  <View
                    className="min-h-11 flex-row items-center gap-1.5 px-2"
                    accessibilityLabel={t('%{bar} is in Tonight', { bar: venue.name })}
                  >
                    <Check size={16} color={colors.mutedForeground} />
                    <Text className="text-sm text-muted-foreground">{t('In Tonight')}</Text>
                  </View>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    accessibilityLabel={t('Add %{bar} to Tonight', { bar: venue.name })}
                    disabled={!ready}
                    onPress={(event) => {
                      event.stopPropagation();
                      add(venue, offer);
                    }}
                  >
                    <Plus size={16} color={colors.primary} />
                    <Text>{t('Add to Tonight')}</Text>
                  </Button>
                )}
              </View>
            )}
          </View>
          <PriceSourceNote offer={offer} />
          {!comparisonEligible && (
            <Text className="mt-1 text-xs text-muted-foreground">{notComparableNote}</Text>
          )}
        </CardContent>
      </Card>
    </Pressable>
  );
}
