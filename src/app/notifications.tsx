import { useAppNavigation } from '@/lib/use-app-navigation';
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import Bell from 'lucide-react-native/icons/bell';
import MapPin from 'lucide-react-native/icons/map-pin';
import { Screen, ScreenHeader, ScreenScroll, EmptyState } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { pushToken, supportsPush, pushUnavailableMessage } from '@/lib/notifications';

export default function NotificationsScreen() {
  const appNavigation = useAppNavigation();
  const s = useStore(),
    { t, locale, language } = useTranslation(),
    { colors } = useAppTheme();
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const latest = useRef(s);
  useEffect(() => {
    latest.current = s;
  }, [s]);
  const [opening, setOpening] = useState(!!groupId),
    [openFailed, setOpenFailed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    if (!s.ready) return;
    let active = true;
    const open = async () => {
      try {
        if (groupId) await latest.current.openNotificationGroup(groupId);
      } catch (e) {
        if (active) {
          setOpenFailed(true);
          setError(e instanceof Error ? e.message : 'Could not open the group.');
        }
      } finally {
        if (active) setOpening(false);
      }
    };
    void open();
    return () => {
      active = false;
    };
  }, [groupId, s.ready]);
  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update notifications. Try again.');
    } finally {
      setBusy(false);
    }
  }
  const unread = s.groupNotifications.filter(
    (n) => n.revision > s.notificationsReadRevision,
  ).length;
  return (
    <Screen>
      <ScreenHeader title={t('Notifications')} />
      <ScreenScroll>
        {!!error && (
          <Text accessibilityRole="alert" className="mb-3 text-destructive">
            {t(error)}
          </Text>
        )}
        {opening ? (
          <Text>{t('Opening group…')}</Text>
        ) : openFailed ? null : !s.shared || s.readonly ? (
          <EmptyState
            title={t('Join a group for notifications')}
            description={t('Get updates when friends check in and invite you to join them.')}
            icon={<Bell size={30} color={colors.primary} />}
          />
        ) : (
          <View className="gap-4">
            <Card className="gap-3 p-4">
              <View className="flex-row items-center gap-2">
                <Bell size={20} color={colors.primary} />
                <Text className="flex-1 font-semibold">{t('Group alerts')}</Text>
              </View>
              <Text className="text-sm text-muted-foreground">
                {t('Get updates when friends check in and invite you to join them.')}
              </Text>
              {supportsPush ? (
                <Button
                  variant={s.pushEnabled ? 'outline' : 'default'}
                  disabled={busy}
                  onPress={() =>
                    void act(async () => {
                      if (s.pushEnabled) await s.disablePush();
                      else {
                        const token = await pushToken(true);
                        if (token) await s.enablePush(token, language);
                      }
                    })
                  }
                >
                  <Text>{t(s.pushEnabled ? 'Turn off push alerts' : 'Enable push alerts')}</Text>
                </Button>
              ) : (
                <Text className="text-sm text-muted-foreground">{t(pushUnavailableMessage)}</Text>
              )}
            </Card>
            <View className="flex-row items-center justify-between gap-2">
              <Text accessibilityRole="header" className="flex-1 text-lg font-semibold">
                {t('Group activity')}
              </Text>
              {!!unread && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onPress={() =>
                    void act(() =>
                      s.readNotifications(Math.max(...s.groupNotifications.map((n) => n.revision))),
                    )
                  }
                >
                  <Text>{t('Mark all read')}</Text>
                </Button>
              )}
            </View>
            {!s.groupNotifications.length && (
              <Text className="text-sm text-muted-foreground">
                {t(
                  'No updates yet. Check in at a bar or send a Come here invite to get the evening started.',
                )}
              </Text>
            )}
            {[...s.groupNotifications].reverse().map((n) => (
              <Card key={n.id} className="gap-2 p-4">
                <View className="flex-row items-center gap-2">
                  {n.revision > s.notificationsReadRevision && (
                    <View
                      accessibilityLabel={t('Unread')}
                      className="h-2 w-2 rounded-full bg-primary"
                    />
                  )}
                  <Text className="flex-1 font-semibold">
                    {t(n.kind === 'come-here' ? 'Come here!' : 'Group check-in')}
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    {new Date(n.createdAt).toLocaleString(locale, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                </View>
                <Text>
                  {t(
                    n.kind === 'come-here'
                      ? '%{name} wants you to join them at %{venue}.'
                      : '%{name} checked in at %{venue}.',
                    { name: n.memberName, venue: n.venueName },
                  )}
                </Text>
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    if (n.revision > s.notificationsReadRevision)
                      void act(() => s.readNotifications(n.revision));
                    appNavigation.open({ pathname: '/explore', params: { venue: n.venueId } });
                  }}
                >
                  <MapPin size={16} color={colors.primary} />
                  <Text>{t('Show bar on map')}</Text>
                </Button>
              </Card>
            ))}
          </View>
        )}
      </ScreenScroll>
    </Screen>
  );
}
