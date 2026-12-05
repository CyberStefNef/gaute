import { useAppTheme } from '@/lib/appearance';
import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
  type ScrollViewProps,
} from 'react-native';
import { SafeAreaView } from '@/components/ui/safe-area';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePathname, useLocalSearchParams, type Href } from 'expo-router';
import { screenParentPath, sheetForPath } from '@/lib/navigation';
import { AppHeader } from './app-header';
import { useAppNavigation } from '@/lib/use-app-navigation';
import Animated, { useAnimatedRef } from 'react-native-reanimated';
import {
  CompanionSurfaceScope,
  CompanionScrollProvider,
  useCompanionScroll,
} from '@gaute/companion-engine/react-native';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/lib/language';
import { useGauteRouteSpot } from './gaute-spot';
import { useGaute } from '@/lib/gaute-context';
import { webAttributes } from '@/lib/web-attributes';
import { useGamePresentation } from '@/lib/game-presentation';

export const contentStyle = {
  width: '100%' as const,
  maxWidth: 760,
  alignSelf: 'center' as const,
  padding: 16,
  // Gaute stands on the tab bar (48 pt) and hides while content is under him.
  // This empty end of every page is where he can be seen.
  paddingBottom: 72,
};

/** The empty space a scroll view's style reserves after its last item. */
export function contentEndInset(style: ScrollViewProps['contentContainerStyle']) {
  const flat = StyleSheet.flatten(style) ?? {};
  const inset = flat.paddingBottom ?? flat.paddingVertical ?? flat.padding;
  return typeof inset === 'number' ? inset : 0;
}

export function Screen({
  children,
  scope: requestedScope,
  game = false,
}: {
  children: React.ReactNode;
  scope?: string;
  game?: boolean;
}) {
  const path = usePathname();
  const [scope] = React.useState(requestedScope ?? path);
  useGamePresentation(game);
  return (
    <CompanionSurfaceScope scope={scope}>
      <SafeAreaView
        edges={game ? ['top', 'left', 'right', 'bottom'] : ['top', 'left', 'right']}
        className="flex-1 bg-background"
        {...webAttributes({ companionScope: scope })}
      >
        <KeyboardAvoidingView
          className="flex-1"
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {children}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </CompanionSurfaceScope>
  );
}

export function ScreenHeader({
  title,
  fallback,
  backLabel = 'Back',
  action,
}: {
  title: string;
  fallback?: Href;
  backLabel?: string;
  action?: React.ReactNode;
}) {
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const spot = useGauteRouteSpot(title);
  const path = usePathname();
  const params = useLocalSearchParams<{ mode?: string }>();
  return (
    <AppHeader
      ref={spot}
      title={title}
      leading={
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={t(backLabel)}
          onPress={() => navigation.back(fallback ?? (screenParentPath(path, params.mode) as Href))}
        >
          <ArrowLeft size={22} color={colors.foreground} />
        </Button>
      }
      action={action}
    />
  );
}

export function ScreenScroll({
  contentContainerStyle,
  children,
  onScroll,
  onScrollEndDrag,
  onScrollBeginDrag,
  onMomentumScrollBegin,
  onMomentumScrollEnd,
  onContentSizeChange,
  companionScope,
  ...props
}: ScrollViewProps & { companionScope?: string }) {
  const gaute = useGaute();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  // Sheets reach the bottom of the screen; keep their end clear of the gesture area.
  const containerStyle = [
    contentStyle,
    sheetForPath(path) ? { paddingBottom: contentStyle.paddingBottom + insets.bottom } : null,
    contentContainerStyle,
  ];
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scroll = useCompanionScroll(companionScope ?? path, scrollRef, {
    inset: contentEndInset(containerStyle),
  });
  return (
    <Animated.ScrollView
      ref={scrollRef}
      className="flex-1"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={containerStyle}
      onContentSizeChange={(width, height) => {
        scroll.onContentSizeChange(width, height);
        onContentSizeChange?.(width, height);
      }}
      onScroll={
        onScroll
          ? (event) => {
              scroll.recordOffset(event.nativeEvent.contentOffset.y);
              onScroll(event);
            }
          : scroll.onScroll
      }
      scrollEventThrottle={16}
      onScrollBeginDrag={(event) => {
        scroll.begin();
        onScrollBeginDrag?.(event);
      }}
      onMomentumScrollBegin={(event) => {
        scroll.begin();
        onMomentumScrollBegin?.(event);
      }}
      onScrollEndDrag={(event) => {
        onScrollEndDrag?.(event);
        gaute.pageChanged();
      }}
      onMomentumScrollEnd={(event) => {
        onMomentumScrollEnd?.(event);
        gaute.pageChanged();
      }}
      {...props}
    >
      <CompanionScrollProvider
        offset={scroll.offset}
        activity={scroll.activity}
        readOffset={scroll.readOffset}
        extent={scroll.extent}
      >
        {children}
      </CompanionScrollProvider>
    </Animated.ScrollView>
  );
}

/** The one quiet message for an empty list or section. */
export function EmptyNote({ children }: { children: string }) {
  return <Text className="py-2 text-sm leading-5 text-muted-foreground">{children}</Text>;
}

export function EmptyState({
  title,
  description,
  icon,
  children,
  className,
}: {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <View className={cn('flex-row items-start gap-3 py-3', className)}>
      {icon ? <View className="mt-0.5 shrink-0">{icon}</View> : null}
      <View className="min-w-0 flex-1 gap-1">
        <Text accessibilityRole="header" className="text-left text-base font-semibold">
          {title}
        </Text>
        {!!description && (
          <Text className="text-left text-sm leading-5 text-muted-foreground">{description}</Text>
        )}
        {children && <View className="mt-2 flex-row flex-wrap gap-2">{children}</View>}
      </View>
    </View>
  );
}
