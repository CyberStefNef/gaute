import { View } from 'react-native';
import { openURL } from 'expo-linking';
import { guideReference } from '@/lib/public-prices';
import { useTranslation } from '@/lib/language';
import { Text } from './ui/text';
import { Button } from './ui/button';

export function PriceSourceNote({
  offer,
  details = false,
}: {
  offer: Parameters<typeof guideReference>[0];
  details?: boolean;
}) {
  const { t } = useTranslation();
  const reference = guideReference(offer);
  if (!reference) return null;
  return (
    <View className="mt-1 gap-1">
      <Text className="text-xs text-muted-foreground">
        {reference.date
          ? t(reference.observed ? 'Reported visit · %{date}' : 'Guide record · %{date}', {
              date: reference.date,
            })
          : t('Undated guide report')}
      </Text>
      {details && (
        <>
          <Text className="text-xs leading-5 text-muted-foreground">
            {t('Guide report; current operator price not confirmed.')}
            {!reference.observed &&
              reference.date &&
              ' ' + t('This is the guide record date, not a venue price confirmation.')}
          </Text>
          <Button variant="outline" onPress={() => void openURL(reference.source)}>
            <Text>{t('Price source')}</Text>
          </Button>
        </>
      )}
    </View>
  );
}
