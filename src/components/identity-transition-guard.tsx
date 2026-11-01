import { useEffect } from 'react';
import { Modal } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSocial } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { SafeAreaView, ModalSafeAreaProvider } from './ui/safe-area';
import { Text } from './ui/text';
import { Button } from './ui/button';

export function IdentityTransitionGuard() {
  const { transition } = useSocial(),
    path = usePathname(),
    { t } = useTranslation();
  const target =
    transition?.kind === 'merge'
      ? '/identity-merge'
      : transition?.kind === 'pair'
        ? '/identity-transfer'
        : '/identity-settings';
  const paused = Boolean(transition && path !== target);
  useEffect(() => {
    if (paused) router.replace(target);
  }, [paused, target]);
  return (
    <Modal visible={paused} animationType="none" onRequestClose={() => router.replace(target)}>
      <ModalSafeAreaProvider>
        <SafeAreaView className="flex-1 justify-center gap-4 bg-background p-6">
          <Text>{t('Finish profile setup to continue. Your data is saved.')}</Text>
          <Button onPress={() => router.replace(target)}>
            <Text>{t('Continue profile setup')}</Text>
          </Button>
        </SafeAreaView>
      </ModalSafeAreaProvider>
    </Modal>
  );
}
