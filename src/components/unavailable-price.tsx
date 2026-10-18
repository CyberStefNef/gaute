import { useCurrency } from '@/lib/currency-context';
import { useMemo } from 'react';
import { View } from 'react-native';
import { cheapest, perHalf, type Venue } from '@/lib/domain';
import { cityForVenue } from '@/lib/cities';
import { useTranslation } from '@/lib/language';
import { Button } from './ui/button';
import { Text } from './ui/text';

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
  const { t, number } = useTranslation();
  const { format } = useCurrency();
  const offer = useMemo(() => (date ? cheapest(venue, date) : undefined), [venue, date]);
  const currency = cityForVenue(venue).currency;
  return (
    <View className="gap-1">
      {offer ? (
        <>
          <Text className="text-sm font-medium">
            {offer.beer} · {format(perHalf(offer), offer.currency || currency)} / {number(0.5)} L
          </Text>
          {offer.ml !== 500 && (
            <Text className="text-xs text-muted-foreground">
              {t('Pay')} {format(offer.price, offer.currency || currency)} {t('for')}{' '}
              {number(offer.ml / 1000)} L
            </Text>
          )}
          <Text className="text-xs text-muted-foreground">{t('Outside your filters')}</Text>
          {onClearFilters && (
            <Button variant="outline" size="sm" className="mt-2" onPress={onClearFilters}>
              <Text>{t('Clear price filters')}</Text>
            </Button>
          )}
        </>
      ) : (
        <Text className="text-sm text-muted-foreground">
          {t(venue.offers.length ? 'No eligible price at this time' : 'No price yet')}
        </Text>
      )}
    </View>
  );
}
