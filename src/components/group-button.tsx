import { useRef } from 'react';
import type { ViewInstance } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import Users from 'lucide-react-native/icons/users';
import { useStore } from '@/lib/store';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { useTourTarget } from './use-tour-target';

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
  const button = useRef<ViewInstance>(null);
  useTourTarget('group', button);
  if (store.shared || store.groupClosed || store.leftTonight) return null;
  return (
    <Button
      ref={button}
      variant="outline"
      size="sm"
      className="flex-row gap-2 px-3"
      onPress={() => navigation.open('/group')}
    >
      <Users size={18} color={colors.foreground} />
      <Text>{t('Plan with friends')}</Text>
    </Button>
  );
}
