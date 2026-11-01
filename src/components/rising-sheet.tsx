import { useLayoutEffect, type ReactNode } from 'react';
import { View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import X from 'lucide-react-native/icons/x';
import { useGaute } from '@/lib/gaute-context';
import { useAppTheme } from '@/lib/appearance';
import { gauteSheetTop } from '@/lib/gaute-interactions';
import type { SheetRoute } from '@/lib/navigation';
import { GauteCompanion } from './gaute-companion';
import { Button } from './ui/button';
import { Text } from './ui/text';

/** Shared sheet surface and UI-thread clock for routed tasks. */
export function RisingSheet({ layer, children }: { layer: SheetRoute; children: ReactNode }) {
  const gaute = useGaute();
  const { colors } = useAppTheme();
  const { height } = useWindowDimensions();
  const progress = useSharedValue(0);
  const sheet = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.round(gauteSheetTop(progress.value, height)) }],
  }));
  useLayoutEffect(() => {
    // Deep links and saved routes can mount without a button preparing Gaute.
    if (gaute.getSnapshot().interaction?.kind !== layer) gaute.interactWith(layer);
  }, [gaute, layer]);
  return (
    <GestureHandlerRootView style={{ flex: 1, overflow: 'hidden' }}>
      <SafeAreaProvider>
        <Animated.View style={[{ flex: 1, backgroundColor: colors.background }, sheet]}>
          {children}
        </Animated.View>
        <GauteCompanion layer={layer} transitionProgress={progress} />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export function RisingSheetHeader({
  title,
  closeLabel,
  onClose,
  contentContainerStyle,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  return (
    <View className="border-b border-border bg-card">
      <View
        className="w-full max-w-xl flex-row items-center justify-between self-center px-5 py-3"
        style={contentContainerStyle}
      >
        <Text accessibilityRole="header" className="text-xl font-semibold">
          {title}
        </Text>
        <Button variant="ghost" size="icon" accessibilityLabel={closeLabel} onPress={onClose}>
          <X size={22} color={colors.primary} />
        </Button>
      </View>
    </View>
  );
}
