import { View } from 'react-native';
import type { Venue } from '@/lib/domain';
import { cityForVenue } from '@/lib/cities';
import { unsizedPricesForDisplay } from '@/lib/serving-evidence';
import { useCurrency } from '@/lib/currency-context';
import { useTranslation } from '@/lib/language';
import { Text } from './ui/text';
import { PriceSourceNote } from './price-source-note';

export function UnsizedPrices({ venue, details = false }: { venue: Venue; details?: boolean }) {
  const { t } = useTranslation();
  const { format } = useCurrency();
  const prices = unsizedPricesForDisplay(venue);
  return (
    <View className="gap-2">
      {(details ? prices : prices.slice(0, 1)).map((price) => (
        <View key={price.id} className="gap-1">
          <Text className="text-sm font-medium">
            {price.beer} · {format(price.price, price.currency || cityForVenue(venue).currency)}
          </Text>
          {details && !!price.condition && (
            <Text className="text-xs text-muted-foreground">{price.condition}</Text>
          )}
          <PriceSourceNote offer={price} details={details} />
        </View>
      ))}
      <Text className="text-xs text-muted-foreground">{t('Serving size not published')}</Text>
      <Text className="text-xs text-muted-foreground">
        {t('Not included in price comparisons')}
      </Text>
    </View>
  );
}
