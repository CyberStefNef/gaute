import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { AccountSettings } from '@/components/account-settings';
import { OfflineMapsSettings } from '@/components/offline-maps-settings';
import { LocalUsageSettings } from '@/components/local-usage-settings';
import { GroupDataDeletion } from '@/components/group-data-deletion';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';

export default function SettingsScreen() {
  const { t } = useTranslation();
  const savedGroups = useStore((state) => state.savedGroups);
  return (
    <Screen>
      <ScreenHeader title={t('Settings')} fallback="/account" />
      <ScreenScroll>
        <AccountSettings />
        <LocalUsageSettings />
        <OfflineMapsSettings />
        {savedGroups.map((group) => (
          <GroupDataDeletion key={group.invite} invite={group.invite} label={group.label} />
        ))}
        <GroupDataDeletion />
      </ScreenScroll>
    </Screen>
  );
}
