import { View } from 'react-native';
import type { Offer } from '@/lib/domain';
import { useCurrency } from '@/lib/currency-context';
import { useTranslation } from '@/lib/language';
import { Text } from './ui/text';

export function PriceEstimateNote({
  offer,
  currency,
  details = false,
}: {
  offer: Pick<Offer, 'priceEstimate' | 'volumeEstimate' | 'currency' | 'ml'>;
  currency: string;
  details?: boolean;
}) {
  const { t, number } = useTranslation();
  const { format } = useCurrency();
  const estimate = offer.priceEstimate;
  const volume = offer.volumeEstimate;
  if (volume && !estimate)
    return (
      <View className="mt-1 gap-1">
        <Text className="text-xs text-muted-foreground">
          {t('Estimated serving size')} · ≈ {number(offer.ml)} ml
        </Text>
      </View>
    );
  if (!estimate) return null;
  if (!details)
    return <Text className="text-xs text-muted-foreground">{t('Estimated price')}</Text>;
  return (
    <View className="mt-2 gap-1">
      <Text className="text-sm font-medium">
        {t('Estimated price')} · ≈ {format(estimate.low, offer.currency || currency)}–
        {format(estimate.high, offer.currency || currency)} · {number(offer.ml)} ml
      </Text>
      <Text className="text-xs text-muted-foreground">{t('Not a verified venue price')}</Text>
    </View>
  );
}
