import { useShallow } from 'zustand/react/shallow';
import UserPlus from 'lucide-react-native/icons/user-plus';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function InviteButton({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation(),
    { colors } = useAppTheme(),
    { ready, shared, shareUrl } = useStore(
      useShallow((state) => ({
        ready: state.ready,
        shared: state.shared,
        shareUrl: state.shareUrl,
      })),
    ),
    navigation = useAppNavigation();
  return (
    <Button
      variant={compact ? 'ghost' : 'secondary'}
      size={compact ? 'icon' : 'sm'}
      className={compact ? 'shrink-0' : 'shrink-0 gap-2 rounded-full border border-primary/20 px-4'}
      accessibilityLabel={t('Invite')}
      disabled={!ready || (shared && !shareUrl)}
      onPress={() => navigation.open('/invite')}
    >
      <UserPlus
        size={compact ? 22 : 18}
        color={compact ? colors.foreground : colors.secondaryForeground}
      />
      {!compact && (
        <Text numberOfLines={1} className="font-semibold">
          {t('Invite')}
        </Text>
      )}
    </Button>
  );
}
