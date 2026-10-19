import { useAppNavigation } from '@/lib/use-app-navigation';
import { View } from 'react-native';
import { useTranslation } from '@/lib/language';
import { Text } from './ui/text';
import { Button } from './ui/button';

export function InviteScanner() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  return (
    <View className="gap-4 p-4">
      <Text>{t('Scan the invite with your phone’s camera, or paste the link in Tonight.')}</Text>
      <Button onPress={() => appNavigation.open('/tonight', 'replace')}>
        <Text>{t('Go to my Tonight')}</Text>
      </Button>
    </View>
  );
}
