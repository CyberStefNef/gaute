import { useAppTheme } from '@/lib/appearance';
import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
  type ScrollViewProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/lib/language';

export const contentStyle = {
  width: '100%' as const,
  maxWidth: 760,
  alignSelf: 'center' as const,
  padding: 20,
  paddingBottom: 40,
};

export function Screen({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function ScreenHeader({
  title,
  fallback = '/',
  backLabel = 'Back',
  action,
}: {
  title: string;
  fallback?: Href;
  backLabel?: string;
  action?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  return (
    <View className="border-b border-border bg-card">
      <View className="w-full max-w-3xl flex-row items-center gap-3 self-center px-4 py-3">
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={t(backLabel)}
          onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
        >
          <ArrowLeft size={22} color={colors.primary} />
        </Button>
        <Text
          accessibilityRole="header"
          className="min-w-0 flex-1 text-xl font-semibold tracking-tight"
          numberOfLines={1}
        >
          {title}
        </Text>
        {action}
      </View>
    </View>
  );
}

export function ScreenScroll({ contentContainerStyle, ...props }: ScrollViewProps) {
  return (
    <ScrollView
      className="flex-1"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={[contentStyle, contentContainerStyle]}
      {...props}
    />
  );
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
