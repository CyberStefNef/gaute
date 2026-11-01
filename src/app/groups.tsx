import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import SavedGroups from '@/components/saved-groups';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';

export default function Groups() {
  const savedGroups = useStore((state) => state.savedGroups);
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  return (
    <Screen>
      <ScreenHeader title={t('Your groups')} fallback="/group" />
      <ScreenScroll>
        {savedGroups.length ? (
          <SavedGroups onOpened={() => navigation.back('/group')} />
        ) : (
          <View className="items-start gap-4">
            <Text>{t('No saved groups yet')}</Text>
            <Button onPress={() => navigation.back('/group')}>
              <Text>{t('Create shared plan')}</Text>
            </Button>
          </View>
        )}
      </ScreenScroll>
    </Screen>
  );
}
