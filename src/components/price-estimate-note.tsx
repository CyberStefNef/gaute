import { View } from 'react-native';
import { openURL } from 'expo-linking';
import type { Offer } from '@/lib/domain';
import { useCurrency } from '@/lib/currency-context';
import { useTranslation } from '@/lib/language';
import { Text } from './ui/text';
import { Button } from './ui/button';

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
        {details && (
          <>
            <Text className="text-xs text-muted-foreground">
              {t(volume.confidence === 'low' ? 'Low confidence' : 'Medium confidence')}
            </Text>
            <Text className="text-xs leading-5 text-muted-foreground">{volume.basis}</Text>
            {volume.sources.map((source, index) => (
              <Button key={source} variant="outline" onPress={() => void openURL(source)}>
                <Text>
                  {t('Serving size evidence')} {index + 1}
                </Text>
              </Button>
            ))}
          </>
        )}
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
      <Text className="text-xs text-muted-foreground">
        {t(estimate.confidence === 'low' ? 'Low confidence' : 'Medium confidence')}
        {' · '}
        {t('Not a verified venue price')}
      </Text>
      <Text className="text-xs leading-5 text-muted-foreground">{estimate.basis}</Text>
    </View>
  );
}
