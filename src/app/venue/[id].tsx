import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useNow } from '@/lib/use-now';
import { useCurrency } from '@/lib/currency-context';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Screen, ScreenHeader, ScreenScroll, EmptyState } from '@/components/screen';
import { Card } from '@/components/ui/card';
import { router, useLocalSearchParams } from 'expo-router';
import MapPin from 'lucide-react-native/icons/map-pin';
import Plus from 'lucide-react-native/icons/plus';
import Check from 'lucide-react-native/icons/check';
import Heart from 'lucide-react-native/icons/heart';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { useStore } from '@/lib/store';
import { perHalf, authoritativeOffers } from '@/lib/domain';
import { offerForDisplay, priceAvailabilityLabel } from '@/lib/price-display';
import { offerTermsLabel } from '@/lib/offer-terms';
import { cityForVenue } from '@/lib/cities';
import { VenueOffers } from '@/components/venue-offers';
import { PriceProposal } from '@/components/price-proposal';
import { VenueDirections } from '@/components/venue-directions';
import { priceLabel, comparisonPriceLabel } from '@/lib/price-estimates';
import { PriceEstimateNote } from '@/components/price-estimate-note';
import { PriceSourceNote } from '@/components/price-source-note';
import { VenueAccessNote } from '@/components/venue-access-note';
import { restrictedVenue } from '@/lib/venue-access';
import { UnsizedPrices } from '@/components/unsized-prices';
import { unsizedPricesForDisplay } from '@/lib/serving-evidence';
import { useLinkedVenue } from '@/lib/use-linked-venue';
import { VenueActions } from '@/components/venue-actions';
import { VenueReportAction, VenueReportNotice } from '@/components/venue-reports';
export default function VenueDetail() {
  const appNavigation = useAppNavigation();
  const { t, number: money, locale } = useTranslation();
  const { format } = useCurrency();
  const { colors } = useAppTheme();
  const { id, offer: offerId } = useLocalSearchParams<{
    id: string;
    offer?: string;
  }>();
  const {
    setCity,
    add,
    plan,
    readonly,
    sharedError,
    ready,
    favoritePlaces,
    favoritesReady,
    favoritesError,
    toggleFavorite,
  } = useStore(
    useShallow((state) => ({
      setCity: state.setCity,
      add: state.add,
      plan: state.plan,
      readonly: state.readonly,
      sharedError: state.sharedError,
      ready: state.ready,
      favoritePlaces: state.favoritePlaces,
      favoritesReady: state.favoritesReady,
      favoritesError: state.favoritesError,
      toggleFavorite: state.toggleFavorite,
    })),
  );
  const [savingFavorite, setSavingFavorite] = useState(false),
    [favoriteError, setFavoriteError] = useState('');
  const { venue, status, retry } = useLinkedVenue(id);
  const now = useNow();
  const [, setAdded] = useState(false);
  useEffect(() => {
    if (venue) setCity(cityForVenue(venue).id);
  }, [venue, setCity]);
  if (!venue)
    return (
      <Screen>
        <ScreenHeader title={t('Venue details')} />
        <ScreenScroll>
          <EmptyState
            title={t(status === 'loading' ? 'Loading prices…' : 'Venue unavailable')}
            description={t(
              status === 'failed'
                ? 'Connect to the internet to download prices. They will be saved for offline use.'
                : 'This place is currently unavailable.',
            )}
          >
            {status !== 'loading' && (
              <Button variant="outline" onPress={() => void retry()}>
                <Text>{t('Retry')}</Text>
              </Button>
            )}
            <Button onPress={() => appNavigation.back('/explore')}>
              <Text>{t('Back')}</Text>
            </Button>
          </EmptyState>
        </ScreenScroll>
      </Screen>
    );

  const city = cityForVenue(venue);
  const offer =
    authoritativeOffers(venue).find((o) => o.id === offerId) ?? offerForDisplay(venue, now);
  const priceStatus = restrictedVenue(venue)
    ? 'Check access and availability'
    : offer
      ? priceAvailabilityLabel(offer, now)
      : undefined;
  const condition = offer ? offerTermsLabel(offer.condition, t, locale) : '';
  const AddIcon = plan.some((p) => p.venueId === venue.id) ? Check : Plus;
  const hasLocation = venue.latitude !== null && venue.longitude !== null;
  const closed =
    venue.availability?.status === 'temporarily-closed' ||
    venue.availability?.status === 'permanently-closed';

  return (
    <Screen>
      <ScreenHeader
        title={t('Venue details')}
        backLabel={t('Back')}
        action={<VenueActions venueId={venue.id} />}
      />
      <ScreenScroll>
        <View className="flex-row items-start gap-2">
          <Text
            accessibilityRole="header"
            className="min-w-0 flex-1 text-2xl font-semibold tracking-tight"
          >
            {venue.name}
          </Text>
          <Button
            variant="ghost"
            size="icon"
            disabled={!favoritesReady || savingFavorite}
            accessibilityLabel={t(
              favoritePlaces.includes(venue.id)
                ? 'Remove from my favourite places'
                : 'Save as a favourite place',
            )}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: favoritePlaces.includes(venue.id) }}
            onPress={() => {
              setSavingFavorite(true);
              setFavoriteError('');
              void toggleFavorite(venue.id)
                .catch((value) => setFavoriteError(value.message))
                .finally(() => setSavingFavorite(false));
            }}
          >
            <Heart
              size={22}
              color={colors.primary}
              fill={favoritePlaces.includes(venue.id) ? colors.primary : 'transparent'}
            />
          </Button>
        </View>
        {!!venue.address && (
          <Text className="mt-1 text-sm text-muted-foreground">
            {venue.address} · {t(city.name)}
          </Text>
        )}
        <VenueReportNotice venueId={venue.id} />
        {!!venue.access && (
          <Card className="mt-4 gap-2 p-4">
            <Text className="text-lg font-bold">{t('Venue access')}</Text>
            <VenueAccessNote venue={venue} details />
          </Card>
        )}
        <View className="mb-4 mt-4 flex-row flex-wrap gap-2">
          {hasLocation && (
            <Button
              variant="outline"
              accessibilityLabel={t('Show ') + venue.name + t(' on map')}
              onPress={() =>
                appNavigation.open({
                  pathname: '/explore',
                  params: { venue: venue.id },
                })
              }
            >
              <MapPin size={16} color={colors.primary} />
              <Text>{t('Show on map')}</Text>
            </Button>
          )}
          <VenueDirections key={venue.id} venue={venue} />
        </View>
        {favoriteError || favoritesError ? (
          <Text accessibilityRole="alert">{t(favoriteError || favoritesError)}</Text>
        ) : null}
        {offer ? (
          <Card className="mb-3 gap-0 p-4">
            <View className="flex-row items-start justify-between gap-3">
              <Text className="min-w-0 flex-1 text-base font-semibold">{offer.beer}</Text>
              <View className="items-end">
                <Text className="text-2xl font-semibold">
                  {comparisonPriceLabel(
                    offer,
                    format(perHalf(offer), offer.currency || city.currency),
                  )}
                </Text>
                <Text className="text-xs text-muted-foreground">{t('per 0.5 L')}</Text>
              </View>
            </View>
            {offer.ml !== 500 && (
              <Text className="mt-1 text-sm text-muted-foreground">
                {priceLabel(offer, format(offer.price, offer.currency || city.currency))} ·{' '}
                {money(offer.ml / 1000)} L
              </Text>
            )}
            <PriceEstimateNote offer={offer} currency={city.currency} details />
            <PriceSourceNote offer={offer} details />
            {!!condition && <Text className="mt-2 text-sm text-muted-foreground">{condition}</Text>}
            {!!priceStatus && (
              <Text className="mt-2 text-sm text-muted-foreground">{t(priceStatus)}</Text>
            )}
            {!readonly && (
              <Button
                className="mt-3"
                disabled={!ready || plan.some((p) => p.venueId === venue.id)}
                onPress={() => {
                  setAdded(add(venue, offer));
                }}
              >
                <AddIcon size={16} color={colors.primaryForeground} />
                <Text>
                  {plan.some((p) => p.venueId === venue.id) ? t('In Tonight') : t('Add to Tonight')}
                </Text>
              </Button>
            )}
            {!closed && hasLocation && (
              <PriceProposal key={`${venue.id}:${offer.id}`} venue={venue} offer={offer} />
            )}
          </Card>
        ) : closed ? (
          <EmptyState
            className="mb-5"
            title={t(
              venue.availability?.status === 'permanently-closed'
                ? 'Permanently closed'
                : 'Temporarily closed',
            )}
            description={t(
              venue.availability?.status === 'permanently-closed'
                ? 'This venue is closed.'
                : 'Reopening has not been confirmed.',
            )}
          />
        ) : (
          <Card className="mb-5 gap-0 p-5">
            <Text className="text-lg font-bold">
              {t(
                unsizedPricesForDisplay(venue).length
                  ? 'Price comparison unavailable'
                  : 'No price yet',
              )}
            </Text>
            {!!unsizedPricesForDisplay(venue).length && (
              <Text className="mt-2 text-sm text-muted-foreground">
                {t('Published prices are listed below. A serving size is needed for comparisons.')}
              </Text>
            )}
            {!readonly && (
              <Button
                className="mt-3"
                disabled={!ready || plan.some((p) => p.venueId === venue.id)}
                onPress={() => setAdded(add(venue))}
              >
                <AddIcon size={16} color={colors.primaryForeground} />
                <Text>
                  {plan.some((p) => p.venueId === venue.id) ? t('In Tonight') : t('Add to Tonight')}
                </Text>
              </Button>
            )}
            {hasLocation && <PriceProposal key={venue.id} venue={venue} />}
          </Card>
        )}
        {!closed && hasLocation ? (
          <VenueReportAction key={`report:${venue.id}`} venue={venue} />
        ) : null}
        <VenueOffers
          key={venue.id}
          venue={venue}
          selected={offer?.id}
          onSelect={(id) => {
            setAdded(false);
            router.setParams({ offer: id });
          }}
        />
        {!!unsizedPricesForDisplay(venue).length && (
          <Card className="mb-5 gap-3 p-5">
            <Text className="text-lg font-bold">
              {t('Prices without a confirmed serving size')}
            </Text>
            <UnsizedPrices venue={venue} details />
          </Card>
        )}
        {!!sharedError && (
          <Text accessibilityRole="alert" className="mb-4 text-sm text-destructive">
            {t(sharedError)}
          </Text>
        )}
      </ScreenScroll>
    </Screen>
  );
}
