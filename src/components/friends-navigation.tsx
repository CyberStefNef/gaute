import Map from 'lucide-react-native/icons/map';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { AppHeader, AccountButton } from './app-header';
import { InboxButton } from './inbox-button';
import { SocialGhost } from './social-ghost';
import { Button } from './ui/button';

export function FriendsHeader() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  return (
    <AppHeader
      title={t('Friends')}
      action={
        // Same order as every tab: this tab's actions, Inbox, presence status, then Account.
        <>
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={t('Friends map')}
            onPress={() => navigation.open('/social-map')}
          >
            <Map size={22} color={colors.primary} />
          </Button>
          <InboxButton />
          <SocialGhost />
          <AccountButton />
        </>
      }
    />
  );
}
