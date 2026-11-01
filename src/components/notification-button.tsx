import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import React from 'react';
import { View } from 'react-native';
import Bell from 'lucide-react-native/icons/bell';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';
export function NotificationButton() {
  const appNavigation = useAppNavigation();
  const s = useStore(
      useShallow((state) => ({
        unread: state.groupNotifications.filter(
          (item) => item.revision > state.notificationsReadRevision,
        ).length,
        readonly: state.readonly,
        shared: state.shared,
      })),
    ),
    { t } = useTranslation(),
    { colors } = useAppTheme();
  if (!s.shared || s.readonly) return null;
  const unread = s.unread;
  return (
    <Button
      variant="ghost"
      size="icon"
      accessibilityLabel={
        unread ? t('Group activity · %{count} unread', { count: unread }) : t('Group activity')
      }
      onPress={() => appNavigation.open('/notifications')}
    >
      <View>
        <Bell size={21} color={colors.primary} />
        {!!unread && (
          <View className="absolute -right-2 -top-2 min-w-4 items-center rounded-full bg-primary px-1">
            <Text className="text-xs text-primary-foreground">{unread}</Text>
          </View>
        )}
      </View>
    </Button>
  );
}
