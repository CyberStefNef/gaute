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
import ArrowUpRight from 'lucide-react-native/icons/arrow-up-right';
import X from 'lucide-react-native/icons/x';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';
import { Badge } from './ui/badge';
import { useStore } from '@/lib/store';
import { conditionLabel } from '@/lib/copy';
import { perHalf, type Venue, type Offer } from '@/lib/domain';
import { cityForVenue } from '@/lib/cities';
import { useGauteSpot } from './gaute-spot';
import { priceLabel, comparisonPriceLabel, priceAccessibilityLabel } from '@/lib/price-estimates';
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
  const { t, number: money } = useTranslation();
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
  const AddIcon = count ? Check : Plus;
  const condition = conditionLabel(offer.condition);
  const city = cityForVenue(venue);
  const priceUnit = comparisonEligible ? t('per 0.5 L') : money(offer.ml) + ' ml';
  const priceText = (comparisonEligible ? comparisonPriceLabel : priceLabel)(
    offer,
    format(comparisonEligible ? perHalf(offer) : offer.price, offer.currency || city.currency),
  );
  const servingPrice = priceLabel(offer, format(offer.price, offer.currency || city.currency));
  const servingUnit = comparisonEligible ? money(offer.ml / 1000) + ' L' : money(offer.ml) + ' ml';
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
              <Text numberOfLines={2} className="text-base font-semibold leading-5">
                {venue.name}
              </Text>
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
            {!readonly && (
              <Button
                size="icon"
                variant={count ? 'secondary' : 'default'}
                accessibilityLabel={
                  count
                    ? t('%{bar} is in Tonight', { bar: venue.name })
                    : t('Add %{bar} to Tonight', { bar: venue.name })
                }
                disabled={!ready || count > 0}
                onPress={(event) => {
                  event.stopPropagation();
                  add(venue, offer);
                }}
              >
                <AddIcon size={20} color={count ? colors.primary : colors.primaryForeground} />
              </Button>
            )}
          </View>
          {!!condition && (
            <Text className="mt-1 text-xs text-muted-foreground">{t(condition)}</Text>
          )}
          <PriceSourceNote offer={offer} />
          <VenueAccessNote venue={venue} />
          {!comparisonEligible && (
            <Text className="mt-1 text-xs text-muted-foreground">
              {t('Not included in price comparisons')}
            </Text>
          )}
        </Card>
      </Pressable>
    );
  return (
    <Card ref={spot} collapsable={false} testID={'venue-card-' + venue.id} className="gap-0 py-0">
      <CardContent className="p-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Details for ') + venue.name}
          onPress={() =>
            appNavigation.open({
              pathname: '/venue/[id]',
              params: { id: venue.id, offer: offer.id },
            })
          }
          className="flex-row items-start gap-4 rounded-lg active:opacity-70"
        >
          <View className="min-w-0 flex-1">
            <Text className="text-lg font-semibold leading-6">{venue.name}</Text>
            <VenueAccessNote venue={venue} />
            <Text className="mt-1 text-sm text-muted-foreground">{offer.beer}</Text>
            {!!venue.address && (
              <Text className="mt-2 text-xs leading-5 text-muted-foreground">
                {venue.address} · {t(city.name)}
              </Text>
            )}
          </View>
          <View ref={priceSpot} collapsable={false} className="shrink-0 items-end">
            <Text className="text-3xl font-bold tracking-tight text-primary">{priceText}</Text>
            <Text className="text-xs text-muted-foreground">{priceUnit}</Text>
            <PriceEstimateNote offer={offer} currency={city.currency} />
            {!comparisonEligible && (
              <Text className="text-xs text-muted-foreground">
                {t('Check access and availability')}
              </Text>
            )}
            <ArrowUpRight size={16} color={colors.mutedForeground} style={{ marginTop: 8 }} />
          </View>
        </Pressable>
        <>
          <View className="mt-3 flex-row flex-wrap items-center gap-2">
            <Badge ref={pillSpot} collapsable={false} variant="secondary">
              <Text>{offer.ml === 500 ? t('0.5 L') : `${servingPrice} · ${servingUnit}`}</Text>
            </Badge>
            {distance !== undefined && (
              <Text className="text-xs text-muted-foreground">
                {distanceApproximate && t('About ')}
                {distance < 1
                  ? Math.round(distance * 1000) + t(' m away')
                  : money(distance) + t(' km away')}
              </Text>
            )}
          </View>
          {!!condition && (
            <Text className="mt-2 text-xs leading-5 text-muted-foreground">{t(condition)}</Text>
          )}
          <PriceSourceNote offer={offer} />
          {!readonly && (
            <View ref={addSpot} collapsable={false} className="mt-3">
              <Button
                variant={count ? 'secondary' : 'default'}
                size="sm"
                accessibilityLabel={
                  count
                    ? t('%{bar} is in Tonight', { bar: venue.name })
                    : t('Add %{bar} to Tonight', { bar: venue.name })
                }
                disabled={!ready || count > 0}
                onPress={() => add(venue, offer)}
              >
                <AddIcon size={17} color={count ? colors.primary : colors.primaryForeground} />
                <Text>{count ? t('Bar added') : t('Add a bar')}</Text>
              </Button>
            </View>
          )}
        </>
      </CardContent>
    </Card>
  );
}
