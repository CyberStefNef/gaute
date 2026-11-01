import { useShallow } from 'zustand/react/shallow';
import { useEffect, useRef } from 'react';
import { Alert, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { readState, writeState } from '@/lib/storage';
import { pushToken, supportsPush } from '@/lib/notifications';
import { notificationPromptVersion, shouldPromptForNotifications } from '@/lib/notification-prompt';
import { PLAY_TESTING_URL } from '@/lib/native-release';

const storageKey = 'phoneNotificationPromptVersion';
export function NotificationPrompt() {
  const store = useStore(
      useShallow((state) => ({
        enablePush: state.enablePush,
        currentMemberId: state.currentMemberId,
        pushEnabled: state.pushEnabled,
        pendingPushRegistration: state.pendingPushRegistration,
        readonly: state.readonly,
        ready: state.ready,
        shared: state.shared,
      })),
    ),
    { t, language } = useTranslation();
  const latest = useRef(store),
    asked = useRef(false);
  useEffect(() => {
    latest.current = store;
  }, [store]);
  useEffect(() => {
    if (
      !store.ready ||
      !store.shared ||
      store.readonly ||
      store.pendingPushRegistration ||
      Platform.OS === 'web' ||
      asked.current
    )
      return;
    let active = true;
    const version = notificationPromptVersion(supportsPush);
    const save = () => writeState(storageKey, version).catch(() => {});
    void readState<string>(storageKey)
      .then((seenVersion) => {
        if (!active || asked.current) return;
        if (store.pushEnabled) {
          asked.current = true;
          void save();
          return;
        }
        if (
          !shouldPromptForNotifications({
            web: false,
            shared: store.shared,
            readonly: store.readonly,
            pushEnabled: store.pushEnabled,
            seenVersion,
            supportsPush,
          })
        )
          return;
        asked.current = true;
        const memberId = store.currentMemberId;
        Alert.alert(
          t('Phone notifications'),
          t(
            supportsPush
              ? 'Get a phone notification when friends check in or invite you to come here, even when Gaute is closed.'
              : 'Update Gaute to receive phone notifications when friends check in or invite you to come here.',
          ),
          [
            { text: t('Not now'), style: 'cancel', onPress: () => void save() },
            {
              text: t(supportsPush ? 'Enable notifications' : 'Update app'),
              onPress: () =>
                void (async () => {
                  await save();
                  try {
                    if (!supportsPush) {
                      await Linking.openURL(PLAY_TESTING_URL);
                      return;
                    }
                    const token = await pushToken(true);
                    if (
                      token &&
                      latest.current.currentMemberId === memberId &&
                      latest.current.shared &&
                      !latest.current.readonly
                    )
                      await latest.current.enablePush(token, language);
                  } catch (error) {
                    Alert.alert(
                      t('Phone notifications'),
                      t(
                        error instanceof Error
                          ? error.message
                          : 'Could not enable notifications. Try again in Notifications.',
                      ),
                    );
                  }
                })(),
            },
          ],
          { cancelable: false },
        );
      })
      .catch(() => {
        /* Leave settings usable if local storage cannot be read. */
      });
    return () => {
      active = false;
    };
  }, [
    store.ready,
    store.shared,
    store.readonly,
    store.pushEnabled,
    store.pendingPushRegistration,
    store.currentMemberId,
    t,
    language,
  ]);
  return null;
}
