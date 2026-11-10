import { useShallow } from 'zustand/react/shallow';
import Users from 'lucide-react-native/icons/users';
import { useStore } from '@/lib/store';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';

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
      variant="outline"
      className="flex-row justify-start gap-3"
      onPress={() => navigation.open('/group')}
    >
      <Users size={20} color={colors.primary} />
      <Text>{t('Plan with friends')}</Text>
    </Button>
  );
}
