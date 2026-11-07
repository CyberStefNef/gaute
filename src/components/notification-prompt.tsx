import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useRef } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { makeFunctionReference } from 'convex/server';
import { useStore } from '@/lib/store';
import { useSocial } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { readState, writeState } from '@/lib/storage';
import { pushToken, supportsPush } from '@/lib/notifications';
import {
  allNotificationConsentKey,
  type AllNotificationConsent,
  completeNotificationSetup,
  notificationPromptVersion,
  shouldPromptForNotifications,
} from '@/lib/notification-prompt';

const storageKey = 'phoneNotificationPromptVersion';
export function NotificationPrompt() {
  const store = useStore(
    useShallow((state) => ({
      enablePush: state.enablePush,
      currentMemberId: state.currentMemberId,
      pushEnabled: state.pushEnabled,
      pushConsentId: state.pushConsentId,
      pendingPushRegistration: state.pendingPushRegistration,
      readonly: state.readonly,
      ready: state.ready,
      shared: state.shared,
    })),
  );
  const { backend, state } = useSocial(),
    { t, language } = useTranslation(),
    personId = state?.status === 'active' ? state.personId : null;
  const latest = useRef({ store, backend, personId, language }),
    asked = useRef(false),
    flight = useRef(Promise.resolve());
  useEffect(() => {
    latest.current = { store, backend, personId, language };
  }, [store, backend, personId, language]);
  const sync = useCallback((requestPermission: boolean) => {
    const result = flight.current.then(() =>
      completeNotificationSetup({
        read: () => readState<AllNotificationConsent>(allNotificationConsentKey),
        write: (value) => writeState(allNotificationConsentKey, value),
        token: pushToken,
        requestPermission,
        current: () => {
          const current = latest.current;
          if (!current.backend || !current.personId) return null;
          return {
            personId: current.personId,
            enableSocial: (token) =>
              current.backend!.mutation(
                makeFunctionReference<'mutation'>('socialNotifications:enableAll'),
                {
                  token,
                  language: current.language,
                },
              ),
            group: {
              ...current.store,
              enablePush: (token, consentId) =>
                current.store.enablePush(token, current.language, consentId),
            },
          };
        },
      }),
    );
    flight.current = result.catch(() => {});
    return result;
  }, []);
  useEffect(() => {
    if (
      Platform.OS === 'web' ||
      !supportsPush ||
      !store.ready ||
      store.pendingPushRegistration ||
      !backend ||
      !personId
    )
      return;
    let active = true;
    void readState<string>(storageKey)
      .then((seenVersion) => {
        if (!active || asked.current) return;
        if (!shouldPromptForNotifications({ web: false, seenVersion, supportsPush })) return;
        asked.current = true;
        const save = () => writeState(storageKey, notificationPromptVersion(supportsPush));
        Alert.alert(
          t('Phone notifications'),
          t(
            'Get notifications for friend invitations, event updates and reminders, friend check-ins and group activity, even when Gaute is closed. You can change each type in notification settings.',
          ),
          [
            { text: t('Not now'), style: 'cancel', onPress: () => void save().catch(() => {}) },
            {
              text: t('Enable all notifications'),
              onPress: () =>
                void (async () => {
                  try {
                    if (latest.current.personId !== personId) return;
                    await writeState(allNotificationConsentKey, { personId, socialPending: true });
                    await save();
                    await sync(true);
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
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [store.ready, store.pendingPushRegistration, backend, personId, t, sync]);
  useEffect(() => {
    if (Platform.OS === 'web' || !supportsPush || !store.ready) return;
    let active = true;
    const retry = () => {
      if (active) void sync(false).catch(() => {});
    };
    retry();
    const listener = AppState.addEventListener('change', (next) => {
      if (next === 'active') retry();
    });
    return () => {
      active = false;
      listener.remove();
    };
  }, [
    store.ready,
    store.shared,
    store.readonly,
    store.currentMemberId,
    store.pushConsentId,
    store.pendingPushRegistration,
    backend,
    personId,
    sync,
  ]);
  return null;
}
