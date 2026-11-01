import { SocialNotificationRegistration } from './social-notification-registration';
import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { observeNotifications, observePushTokenChanges, pushToken } from '@/lib/notifications';
import type { DevicePushToken } from 'expo-notifications';

export function NotificationObserver() {
  const appNavigation = useAppNavigation();
  const store = useStore(
      useShallow((state) => ({
        enablePush: state.enablePush,
        disablePush: state.disablePush,
        currentMemberId: state.currentMemberId,
        pushEnabled: state.pushEnabled,
        pendingPushRegistration: state.pendingPushRegistration,
        pushConsentId: state.pushConsentId,
        readonly: state.readonly,
        ready: state.ready,
        shared: state.shared,
      })),
    ),
    { language } = useTranslation(),
    latest = useRef(store);
  useEffect(() => {
    latest.current = store;
  }, [store]);
  useEffect(() => {
    if (!store.ready) return;
    return observeNotifications(
      (groupId) => appNavigation.open({ pathname: '/notifications', params: { groupId } }),
      () => appNavigation.open('/social-inbox'),
    );
  }, [store.ready, appNavigation]);
  const groupId = store.shared ? store.currentMemberId : undefined;
  useEffect(() => {
    if (!store.ready || !store.pushEnabled || store.pendingPushRegistration || store.readonly)
      return;
    let active = true;
    let refreshes = Promise.resolve();
    const refresh = (devicePushToken?: DevicePushToken) =>
      (refreshes = refreshes.then(async () => {
        if (!active) return;
        try {
          const token = await pushToken(false, devicePushToken);
          if (!active || latest.current.pendingPushRegistration) return;
          if (token)
            await latest.current.enablePush(token, language, latest.current.pushConsentId ?? null);
          else await latest.current.disablePush();
        } catch {
          /* Keep the saved registration and retry when the app returns online. */
        }
      }));
    void refresh();
    const stopTokenChanges = observePushTokenChanges((token) => void refresh(token));
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      active = false;
      stopTokenChanges();
      sub.remove();
    };
  }, [
    store.ready,
    store.pushEnabled,
    store.pendingPushRegistration,
    store.readonly,
    groupId,
    language,
  ]);
  return <SocialNotificationRegistration />;
}
