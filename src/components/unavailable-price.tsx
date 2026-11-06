import { useCurrency } from '@/lib/currency-context';
import { useMemo } from 'react';
import { View } from 'react-native';
import { cheapest, perHalf, type Venue } from '@/lib/domain';
import { cityForVenue } from '@/lib/cities';
import { useTranslation } from '@/lib/language';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { priceLabel, comparisonPriceLabel } from '@/lib/price-estimates';
import { PriceEstimateNote } from './price-estimate-note';
import { offerForDisplay, priceAvailabilityLabel } from '@/lib/price-display';
import { offerTermsLabel } from '@/lib/offer-terms';
import { VenueAccessNote } from './venue-access-note';
import { UnsizedPrices } from './unsized-prices';
import { unsizedPricesForDisplay } from '@/lib/serving-evidence';

// A named venue can be found even when none of its prices match the filters.
// Keep that distinct from missing data and from a deal that is not valid now.
export function UnavailablePrice({
  venue,
  date,
  onClearFilters,
}: {
  venue: Venue;
  date: Date | null;
  onClearFilters?: () => void;
}) {
  const { t, number, locale } = useTranslation();
  const { format } = useCurrency();
  const comparable = useMemo(() => (date ? cheapest(venue, date) : undefined), [venue, date]);
  const offer = useMemo(
    () => comparable || offerForDisplay(venue, date),
    [comparable, venue, date],
  );
  const currency = cityForVenue(venue).currency;
  return (
    <View className="gap-1">
      <VenueAccessNote venue={venue} />
      {offer ? (
        <>
          <Text className="text-sm font-medium">
            {offer.beer} ·{' '}
            {(comparable ? comparisonPriceLabel : priceLabel)(
              offer,
              format(comparable ? perHalf(offer) : offer.price, offer.currency || currency),
            )}{' '}
            / {comparable ? number(0.5) + ' L' : number(offer.ml) + ' ml'}
          </Text>
          <PriceEstimateNote offer={offer} currency={currency} />
          {comparable && offer.ml !== 500 && (
            <Text className="text-xs text-muted-foreground">
              {t('Pay')} {priceLabel(offer, format(offer.price, offer.currency || currency))}{' '}
              {t('for')} {number(offer.ml / 1000)} L
            </Text>
          )}
          <Text className="text-xs text-muted-foreground">
            {t(
              comparable
                ? 'Outside your filters'
                : priceAvailabilityLabel(offer, date) || 'Check access and availability',
            )}
          </Text>
          {!comparable && (
            <>
              <Text className="text-xs text-muted-foreground">
                {t('Not included in price comparisons')}
              </Text>
              {!!offerTermsLabel(offer.condition, t, locale) && (
                <Text className="text-xs text-muted-foreground">
                  {offerTermsLabel(offer.condition, t, locale)}
                </Text>
              )}
            </>
          )}
          {comparable && onClearFilters && (
            <Button variant="outline" size="sm" className="mt-2" onPress={onClearFilters}>
              <Text>{t('Clear price filters')}</Text>
            </Button>
          )}
        </>
      ) : unsizedPricesForDisplay(venue).length ? (
        <UnsizedPrices venue={venue} />
      ) : (
        <Text className="text-sm text-muted-foreground">
          {t(venue.offers.length ? 'No eligible price at this time' : 'No price yet')}
        </Text>
      )}
    </View>
  );
}
