import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useTranslation } from '@/lib/language';
import Maximize from 'lucide-react-native/icons/maximize';
import X from 'lucide-react-native/icons/x';
import { useState, type ReactNode } from 'react';
import { Modal, View } from 'react-native';
import { ModalSafeAreaProvider, SafeAreaView } from '@/components/ui/safe-area';

type MapViewOptions = {
  expanded: boolean;
  close: () => void;
};

export function ExpandableMap({
  title,
  description,
  actions,
  children,
  expanded: controlledExpanded,
  onExpandedChange,
  height = 224,
}: {
  height?: number;
  title: string;
  description?: string;
  actions?: ReactNode;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  children: (options: MapViewOptions) => ReactNode;
}) {
  const { t } = useTranslation();
  const [internalExpanded, setInternalExpanded] = useState(false);
  const expanded = controlledExpanded ?? internalExpanded;
  const setExpanded = (next: boolean) => {
    setInternalExpanded(next);
    onExpandedChange?.(next);
  };
  const close = () => setExpanded(false);
  const map = (fullScreen: boolean) => (
    <View className="flex-1 bg-card">
      {children({ expanded: fullScreen, close })}
      <View
        pointerEvents="box-none"
        className="absolute left-2 right-2 top-2 flex-row items-start justify-between gap-2"
      >
        <View pointerEvents="box-none" className="flex-row gap-1">
          {actions}
        </View>
        {!fullScreen && (
          <Button
            variant="outline"
            size="icon"
            className="bg-card dark:bg-card"
            accessibilityLabel={t('Expand map')}
            onPress={() => setExpanded(true)}
          >
            <Icon as={Maximize} size={18} />
          </Button>
        )}
      </View>
    </View>
  );

  return (
    <>
      <View style={{ height }} className="overflow-hidden rounded-xl border border-border bg-card">
        {!expanded && map(false)}
      </View>
      <Modal
        visible={expanded}
        animationType="slide"
        presentationStyle="fullScreen"
        supportedOrientations={['portrait', 'landscape']}
        onRequestClose={close}
      >
        <ModalSafeAreaProvider>
          <SafeAreaView className="flex-1 bg-background">
            <View className="flex-row items-center gap-2 border-b border-border bg-card px-3 py-1">
              <View className="min-w-0 flex-1">
                <Text accessibilityRole="header" className="text-sm font-semibold">
                  {title}
                </Text>
                {!!description && (
                  <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
                    {description}
                  </Text>
                )}
              </View>
              <Button
                variant="ghost"
                size="icon"

                accessibilityLabel={t('Close map')}
                onPress={close}
              >
                <Icon as={X} size={18} />
              </Button>
            </View>
            {expanded && map(true)}
          </SafeAreaView>
        </ModalSafeAreaProvider>
      </Modal>
    </>
  );
}
