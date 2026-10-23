import { useShallow } from 'zustand/react/shallow';
import UserPlus from 'lucide-react-native/icons/user-plus';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function InviteButton() {
  const { t } = useTranslation(),
    { colors } = useAppTheme(),
    { ready } = useStore(useShallow((state) => ({ ready: state.ready }))),
    navigation = useAppNavigation();
  return (
    <Button
      variant="secondary"
      size="sm"
      className="shrink-0 gap-2 rounded-full border border-primary/20 px-4"
      accessibilityLabel={t('Invite')}
      disabled={!ready}
      onPress={() => navigation.open('/invite')}
    >
      <UserPlus size={18} color={colors.secondaryForeground} />
      <Text numberOfLines={1} className="font-semibold">
        {t('Invite')}
      </Text>
    </Button>
  );
}
