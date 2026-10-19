import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { AccountSettings } from '@/components/account-settings';
import { OfflineMapsSettings } from '@/components/offline-maps-settings';
import { useTranslation } from '@/lib/language';

export default function SettingsScreen() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('Settings')} fallback="/account" />
      <ScreenScroll>
        <AccountSettings />
        <OfflineMapsSettings />
      </ScreenScroll>
    </Screen>
  );
}
