import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import X from 'lucide-react-native/icons/x';
import { useGaute } from '@/lib/gaute-context';
import { useAppTheme } from '@/lib/appearance';
import { GAUTE_SHEET_DURATION, gauteSheetTop } from '@/lib/gaute-interactions';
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
  const mounted = useRef(false);
  const finish = useCallback(() => {
    if (!mounted.current) return;
    const interaction = gaute.getSnapshot().interaction;
    if (interaction?.kind === layer) gaute.finishInteraction(interaction.id);
  }, [gaute, layer]);
  const sheet = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.round(gauteSheetTop(progress.value, height)) }],
  }));
  useLayoutEffect(() => {
    mounted.current = true;
    // The screen owns its clock. Avatar decoding, measurements and data cannot
    // keep an already-navigated sheet below the display.
    scheduleOnUI(() => {
      'worklet';
      progress.set(
        withTiming(1, { duration: GAUTE_SHEET_DURATION, easing: Easing.linear }, (finished) => {
          if (finished) scheduleOnRN(finish);
        }),
      );
    });
    return () => {
      mounted.current = false;
      scheduleOnUI(() => {
        'worklet';
        cancelAnimation(progress);
      });
    };
  }, [gaute, layer, progress, finish]);
  useEffect(() => {
    // A direct link can arrive without an input handler staging the passenger.
    if (gaute.getSnapshot().interaction?.kind !== layer) gaute.stageNavigation('/' + layer)();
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
          <X size={22} color={colors.foreground} />
        </Button>
      </View>
    </View>
  );
}
