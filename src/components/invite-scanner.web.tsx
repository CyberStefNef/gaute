import { View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from '@/lib/language';
import { Text } from './ui/text';
import { Button } from './ui/button';

export function InviteScanner() {
  const { t } = useTranslation();
  return (
    <View className="gap-4 p-4">
      <Text>{t('Scan the invite with your phone’s camera, or paste the link in Tonight.')}</Text>
      <Button onPress={() => router.replace({ pathname: '/', params: { view: 'tonight' } })}>
        <Text>{t('Go to my Tonight')}</Text>
      </Button>
    </View>
  );
}
