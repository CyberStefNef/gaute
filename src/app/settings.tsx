import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { AccountSettings } from '@/components/account-settings';
import { LocalUsageSettings } from '@/components/local-usage-settings';
import { GroupDataDeletion } from '@/components/group-data-deletion';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { SocialPrivacySettings } from '@/components/social-ghost';
import { MenuListItem } from '@/components/ui/menu-list';
import { SettingsSection } from '@/components/settings-section';
import { useStore } from '@/lib/store';

export default function SettingsScreen() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const savedGroups = useStore((state) => state.savedGroups);
  // A link from Ghost opens the privacy controls first instead of at the middle of a long page.
  const { section } = useLocalSearchParams<{ section?: string }>();
  const privacyFirst = section === 'privacy';
  return (
    <Screen>
      <ScreenHeader title={t('Settings')} fallback="/account" />
      <ScreenScroll>
        {privacyFirst && <SocialPrivacySettings />}
        <AccountSettings>
          {!privacyFirst && <SocialPrivacySettings />}
          <SettingsSection title={t('Account and data')}>
            <MenuListItem
              title={t('Backup & sync')}
              onPress={() => navigation.open('/identity-settings')}
            />
            <MenuListItem
              title={t('Your Gaute data')}
              onPress={() => navigation.open('/my-data')}
            />
            <MenuListItem
              title={t('Safety and blocked people')}
              onPress={() => navigation.open('/social-safety')}
            />
            <MenuListItem
              title={t('Offline maps')}
              onPress={() => navigation.open('/offline-maps')}
            />
          </SettingsSection>
        </AccountSettings>
        <LocalUsageSettings />
        {savedGroups.map((group) => (
          <GroupDataDeletion key={group.invite} invite={group.invite} label={group.label} />
        ))}
        <GroupDataDeletion />
      </ScreenScroll>
    </Screen>
  );
}
