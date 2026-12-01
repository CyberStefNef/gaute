import type { ReactNode } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import X from 'lucide-react-native/icons/x';
import { useTranslation } from '@/lib/language';
import { ModalSafeAreaProvider, SafeAreaView } from './ui/safe-area';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

export function PlanOptions({
  title,
  close,
  children,
  scrollable = true,
  back,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  scrollable?: boolean;
  /** A previous step inside the same dialog. */
  back?: { label: string; onPress: () => void };
}) {
  const { t } = useTranslation();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={back?.onPress ?? close}>
      <ModalSafeAreaProvider>
        <SafeAreaView className="flex-1 bg-black/60">
          <View className="flex-1 items-center justify-center p-4">
            <View
              accessibilityViewIsModal
              className="bg-background border-border max-h-[90%] w-full max-w-sm rounded-xl border p-3"
            >
              <View className="flex-row items-center justify-between gap-2 pb-2">
                {back ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    accessibilityLabel={back.label}
                    onPress={back.onPress}
                  >
                    <Icon as={ArrowLeft} size={20} />
                  </Button>
                ) : null}
                <Text
                  accessibilityRole="header"
                  className="min-w-0 flex-1 px-2 text-lg font-semibold"
                >
                  {title}
                </Text>
                <Button size="icon" variant="ghost" accessibilityLabel={t('Close')} onPress={close}>
                  <Icon as={X} size={20} />
                </Button>
              </View>
              {scrollable ? (
                <ScrollView
                  style={{ flexGrow: 0, flexShrink: 1 }}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ gap: 8 }}
                >
                  {children}
                </ScrollView>
              ) : (
                <View className="gap-2">{children}</View>
              )}
            </View>
          </View>
        </SafeAreaView>
      </ModalSafeAreaProvider>
    </Modal>
  );
}
