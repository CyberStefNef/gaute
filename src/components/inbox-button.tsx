import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import React, { useRef } from 'react';
import { View, type ViewInstance } from 'react-native';
import Inbox from 'lucide-react-native/icons/inbox';
import { useStore } from '@/lib/store';
import { useSocialQuery } from '@/lib/social-context';
import { api } from '../../convex/_generated/api';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { useTourTarget } from './use-tour-target';

/** The one header entry to incoming updates, in the same slot on every tab. */
export function InboxButton() {
  const appNavigation = useAppNavigation();
  const groupUnread = useStore(
    useShallow(
      (state) =>
        state.groupNotifications.filter((item) => item.revision > state.notificationsReadRevision)
          .length,
    ),
  );
  // Friends' updates and waiting invitations count too, once a session exists.
  const inbox = useSocialQuery(api.social.inbox, {});
  const unread = groupUnread + (inbox.data?.filter((item) => !item.read).length ?? 0);
  const { t } = useTranslation(),
    { colors } = useAppTheme();
  const button = useRef<ViewInstance>(null);
  useTourTarget('inbox', button);
  return (
    <Button
      ref={button}
      variant="ghost"
      size="icon"
      accessibilityLabel={unread ? t('Inbox · %{count} unread', { count: unread }) : t('Inbox')}
      onPress={() => appNavigation.open('/social-inbox')}
    >
      <View>
        <Inbox size={22} color={colors.mutedForeground} />
        {!!unread && (
          <View className="absolute -right-1.5 -top-1.5 min-h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1">
            <Text className="text-[10px] font-semibold leading-4 text-primary-foreground">
              {unread}
            </Text>
          </View>
        )}
      </View>
    </Button>
  );
}
