import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import Bell from 'lucide-react-native/icons/bell';
import { Screen, ScreenHeader, ScreenScroll, EmptyState } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { MenuListItem } from '@/components/ui/menu-list';
import { SettingToggle } from '@/components/setting-toggle';
import { Text } from '@/components/ui/text';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import {
  pushToken,
  supportsPush,
  pushUnavailableMessage,
  showNotificationGroup,
  notificationSettingsRequired,
} from '@/lib/notifications';
import { NotificationPermissionError } from '@/lib/notification-policy';

export default function NotificationsScreen() {
  const appNavigation = useAppNavigation();
  const s = useStore(
      useShallow((state) => ({
        openNotificationGroup: state.openNotificationGroup,
        disablePush: state.disablePush,
        enablePush: state.enablePush,
        groupNotifications: state.groupNotifications,
        notificationGroupId: state.notificationGroupId,
        notificationsReadRevision: state.notificationsReadRevision,
        pushEnabled: state.pushEnabled,
        pendingPushRegistration: state.pendingPushRegistration,
        readNotifications: state.readNotifications,
        readonly: state.readonly,
        ready: state.ready,
        shared: state.shared,
      })),
    ),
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
    [settingsRequired, setSettingsRequired] = useState(false),
    [error, setError] = useState('');
  useFocusEffect(
    useCallback(() => {
      if (opening || openFailed || !s.shared || s.readonly) return;
      return showNotificationGroup(s.notificationGroupId ?? null);
    }, [opening, openFailed, s.shared, s.readonly, s.notificationGroupId]),
  );
  useFocusEffect(
    useCallback(() => {
      if (!supportsPush) return;
      let active = true;
      let request = 0;
      const refresh = async () => {
        const revision = ++request;
        try {
          const blocked = await notificationSettingsRequired();
          if (active && revision === request) {
            setSettingsRequired(blocked);
            if (!blocked)
              setError((current) =>
                current === 'Allow notifications in your phone settings to receive group alerts.'
                  ? ''
                  : current,
              );
          }
        } catch {
          /* Permission status can be retried on the next foreground event. */
        }
      };
      void refresh();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
      return () => {
        active = false;
        subscription.remove();
      };
    }, []),
  );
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
      if (e instanceof NotificationPermissionError) setSettingsRequired(e.settingsRequired);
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
      <ScreenHeader title={t('Group activity')} />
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
            <View className="gap-2 border-b border-border pb-3">
              <Text className="text-xs text-muted-foreground">
                {t(
                  'Push alert choices apply to this saved membership, including restored copies on other devices.',
                )}
              </Text>
              {s.pendingPushRegistration && (
                <Text accessibilityRole="alert" className="text-sm text-muted-foreground">
                  {t(
                    'Push alert registration is unconfirmed. Turn it off to revoke any registration.',
                  )}
                </Text>
              )}
              {supportsPush || s.pendingPushRegistration ? (
                <SettingToggle
                  label={t('Group alerts')}
                  checked={(s.pushEnabled || s.pendingPushRegistration) && !settingsRequired}
                  disabled={busy}
                  busy={busy}
                  onPress={() =>
                    void act(async () => {
                      if ((s.pushEnabled || s.pendingPushRegistration) && !settingsRequired)
                        await s.disablePush();
                      else if (settingsRequired) await Linking.openSettings();
                      else {
                        const token = await pushToken(true);
                        if (token) await s.enablePush(token, language);
                      }
                    })
                  }
                />
              ) : (
                <Text className="text-sm text-muted-foreground">{t(pushUnavailableMessage)}</Text>
              )}
              {supportsPush && settingsRequired && (
                <>
                  <Text className="text-sm text-muted-foreground">
                    {t('Allow notifications in your phone settings to receive group alerts.')}
                  </Text>
                  {s.pushEnabled && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onPress={() => void act(() => Linking.openSettings())}
                    >
                      <Text>{t('Open settings')}</Text>
                    </Button>
                  )}
                </>
              )}
            </View>
            {!!unread ? (
              <View className="flex-row items-center justify-end gap-2">
                {!!unread && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onPress={() =>
                      void act(() =>
                        s.readNotifications(
                          Math.max(...s.groupNotifications.map((n) => n.revision)),
                        ),
                      )
                    }
                  >
                    <Text>{t('Mark all read')}</Text>
                  </Button>
                )}
              </View>
            ) : null}
            {!s.groupNotifications.length && (
              <Text className="text-sm text-muted-foreground">{t('No updates yet.')}</Text>
            )}
            {[...s.groupNotifications].reverse().map((n) => (
              <MenuListItem
                divider

                key={n.id}
                unread={n.revision > s.notificationsReadRevision}
                title={t(
                  n.kind === 'come-here'
                    ? '%{name} wants you to join them at %{venue}.'
                    : '%{name} checked in at %{venue}.',
                  { name: n.memberName, venue: n.venueName },
                )}
                description={new Date(n.createdAt).toLocaleString(locale, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                onPress={() => {
                  if (n.revision > s.notificationsReadRevision)
                    void act(() => s.readNotifications(n.revision));
                  appNavigation.open({ pathname: '/explore', params: { venue: n.venueId } });
                }}
              />
            ))}
          </View>
        )}
      </ScreenScroll>
    </Screen>
  );
}
