import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import React from 'react';
import { View } from 'react-native';
import Inbox from 'lucide-react-native/icons/inbox';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';

/** The one header entry to incoming updates, in the same slot on every tab. */
export function InboxButton() {
  const appNavigation = useAppNavigation();
  const unread = useStore(
      useShallow(
        (state) =>
          state.groupNotifications.filter((item) => item.revision > state.notificationsReadRevision)
            .length,
      ),
    ),
    { t } = useTranslation(),
    { colors } = useAppTheme();
  return (
    <Button
      variant="ghost"
      size="icon"
      accessibilityLabel={unread ? t('Inbox · %{count} unread', { count: unread }) : t('Inbox')}
      onPress={() => appNavigation.open('/social-inbox')}
    >
      <View>
        <Inbox size={22} color={colors.primary} />
        {!!unread && (
          <View className="absolute -right-2 -top-2 min-w-4 items-center rounded-full bg-primary px-1">
            <Text className="text-xs text-primary-foreground">{unread}</Text>
          </View>
        )}
      </View>
    </Button>
  );
}
