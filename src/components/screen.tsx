import { useAppTheme } from '@/lib/appearance';
import React from 'react';
import { KeyboardAvoidingView, Platform, View, type ScrollViewProps } from 'react-native';
import { SafeAreaView } from '@/components/ui/safe-area';
import { usePathname, useLocalSearchParams, type Href } from 'expo-router';
import { screenParentPath } from '@/lib/navigation';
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

export const contentStyle = {
  width: '100%' as const,
  maxWidth: 760,
  alignSelf: 'center' as const,
  padding: 16,
  // Gaute stands on the tab bar (48 pt). Let the last item scroll clear of him
  // so he never covers its buttons.
  paddingBottom: 72,
};

export function Screen({
  children,
  scope: requestedScope,
}: {
  children: React.ReactNode;
  scope?: string;
}) {
  const path = usePathname();
  const [scope] = React.useState(requestedScope ?? path);
  return (
    <CompanionSurfaceScope scope={scope}>
      <SafeAreaView
        edges={['top', 'left', 'right']}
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
          <ArrowLeft size={22} color={colors.primary} />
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
  companionScope,
  ...props
}: ScrollViewProps & { companionScope?: string }) {
  const gaute = useGaute();
  const path = usePathname();
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scroll = useCompanionScroll(companionScope ?? path, scrollRef);
  return (
    <Animated.ScrollView
      ref={scrollRef}
      className="flex-1"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={[contentStyle, contentContainerStyle]}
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
      >
        {children}
      </CompanionScrollProvider>
    </Animated.ScrollView>
  );
}

/** The one quiet message for an empty list or section. */
export function EmptyNote({ children }: { children: string }) {
  return <Text className="py-3 text-sm text-muted-foreground">{children}</Text>;
}

export function EmptyState({
  title,
  description,
  icon,
  children,
  className,
}: {
  title: string;
  description: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <View
      className={cn(
        'items-center gap-3 rounded-2xl border border-dashed border-border bg-card px-6 py-8',
        className,
      )}
    >
      {icon && (
        <View className="mb-1 h-14 w-14 items-center justify-center rounded-full bg-secondary">
          {icon}
        </View>
      )}
      <Text className="text-center text-xl font-semibold">{title}</Text>
      <Text className="max-w-sm text-center text-sm leading-6 text-muted-foreground">
        {description}
      </Text>
      {children && <View className="mt-2">{children}</View>}
    </View>
  );
}
