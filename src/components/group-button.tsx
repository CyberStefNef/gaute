import { useShallow } from 'zustand/react/shallow';
import Users from 'lucide-react-native/icons/users';
import { useStore } from '@/lib/store';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';

export function GroupButton() {
  const store = useStore(
    useShallow((state) => ({
      groupClosed: state.groupClosed,
      leftTonight: state.leftTonight,
      shared: state.shared,
    })),
  );
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  if (store.shared || store.groupClosed || store.leftTonight) return null;
  return (
    <Button
      size="icon"
      variant="ghost"
      accessibilityLabel={t('Your groups')}
      onPress={() => navigation.open('/group')}
    >
      <Users size={22} color={colors.primary} />
    </Button>
  );
}
