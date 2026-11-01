import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { AccountSettings } from '@/components/account-settings';
import { LocalUsageSettings } from '@/components/local-usage-settings';
import { GroupDataDeletion } from '@/components/group-data-deletion';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useSocial } from '@/lib/social-context';
import { SocialPrivacySettings } from '@/components/social-ghost';
import { MenuListItem } from '@/components/ui/menu-list';
import { useStore } from '@/lib/store';

export default function SettingsScreen() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const { enabled } = useSocial();
  const savedGroups = useStore((state) => state.savedGroups);
  return (
    <Screen>
      <ScreenHeader title={t('Settings')} fallback="/account" />
      <ScreenScroll>
        <AccountSettings>
          <SocialPrivacySettings />
          {enabled ? (
            <>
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
            </>
          ) : null}
          <MenuListItem
            title={t('Offline maps')}
            onPress={() => navigation.open('/offline-maps')}
          />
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
