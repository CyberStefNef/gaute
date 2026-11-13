import { useShallow } from 'zustand/react/shallow';
import { useCallback, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Button } from '@/components/ui/button';
import { SettingToggle } from '@/components/setting-toggle';
import { Text } from '@/components/ui/text';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import {
  pushToken,
  supportsPush,
  showNotificationGroup,
  notificationSettingsRequired,
} from '@/lib/notifications';
import { NotificationPermissionError } from '@/lib/notification-policy';

export function GroupNotificationSettings() {
  const s = useStore(
    useShallow((state) => ({
      disablePush: state.disablePush,
      enablePush: state.enablePush,
      notificationGroupId: state.notificationGroupId,
      pushEnabled: state.pushEnabled,
      pendingPushRegistration: state.pendingPushRegistration,
      readonly: state.readonly,
      shared: state.shared,
    })),
  );
  const { t, language } = useTranslation();
  const [busy, setBusy] = useState(false),
    [settingsRequired, setSettingsRequired] = useState(false),
    [error, setError] = useState('');
  useFocusEffect(
    useCallback(() => {
      if (!s.shared || s.readonly) return;
      return showNotificationGroup(s.notificationGroupId ?? null);
    }, [s.shared, s.readonly, s.notificationGroupId]),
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
  const registered = s.pushEnabled || s.pendingPushRegistration;
  return (
    <View className="gap-1">
      <SettingToggle
        label={t('Group alerts')}
        checked={!!registered && !settingsRequired}
        disabled={busy || !s.shared || s.readonly || (!supportsPush && !registered)}
        busy={busy}
        onPress={() =>
          void act(async () => {
            if (registered && !settingsRequired) await s.disablePush();
            else if (settingsRequired) await Linking.openSettings();
            else {
              const token = await pushToken(true);
              if (token) await s.enablePush(token, language);
            }
          })
        }
      />
      {supportsPush && (
        <Text className="text-sm leading-5 text-muted-foreground">
          {t(
            !s.shared || s.readonly
              ? 'Available when you join a group.'
              : 'Applies to this group on your linked devices.',
          )}
        </Text>
      )}
      {s.pendingPushRegistration && (
        <Text accessibilityRole="alert" className="text-sm text-muted-foreground">
          {t('Registration unconfirmed. Turn off group alerts to cancel it.')}
        </Text>
      )}
      {supportsPush && settingsRequired && (
        <View className="gap-2">
          <Text className="text-sm leading-5 text-muted-foreground">
            {t('Allow notifications in your phone settings to receive group alerts.')}
          </Text>
          <Button
            className="self-start"
            variant="outline"
            disabled={busy}
            onPress={() => void act(() => Linking.openSettings())}
          >
            <Text>{t('Open settings')}</Text>
          </Button>
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </View>
  );
}
