import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Text } from '@/components/ui/text';

// Retain existing push links. Preferences have one destination.
export default function NotificationsScreen() {
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const navigation = useAppNavigation();
  const ready = useStore((state) => state.ready);
  const openGroup = useStore((state) => state.openNotificationGroup);
  const { t } = useTranslation();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void (async () => {
      try {
        if (groupId) await openGroup(groupId);
        if (active) navigation.open(groupId ? '/social-inbox' : '/social-notifications', 'replace');
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not open the group.');
      }
    })();
    return () => {
      active = false;
    };
  }, [ready, groupId, openGroup, navigation]);
  return (
    <Screen>
      <ScreenHeader title={t('Notification settings')} fallback="/social-inbox" />
      <ScreenScroll>
        <Text accessibilityRole={error ? 'alert' : undefined}>
          {t(error || (groupId ? 'Opening group…' : 'Loading…'))}
        </Text>
      </ScreenScroll>
    </Screen>
  );
}
