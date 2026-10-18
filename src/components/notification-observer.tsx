import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { router } from 'expo-router';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { observeNotifications, pushToken } from '@/lib/notifications';

export function NotificationObserver() {
  const store = useStore(),
    { language } = useTranslation(),
    latest = useRef(store);
  useEffect(() => {
    latest.current = store;
  }, [store]);
  useEffect(() => {
    if (!store.ready) return;
    return observeNotifications((groupId) =>
      router.push({ pathname: '/notifications', params: { groupId } }),
    );
  }, [store.ready]);
  const groupId = store.shared ? store.currentMemberId : undefined;
  useEffect(() => {
    if (!store.ready || !store.pushEnabled || store.readonly) return;
    let active = true;
    const refresh = async () => {
      try {
        const token = await pushToken(false);
        if (!active) return;
        if (token) await latest.current.enablePush(token, language);
        else await latest.current.disablePush();
      } catch {
        /* Keep the saved registration and retry when the app returns online. */
      }
    };
    void refresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [store.ready, store.pushEnabled, store.readonly, groupId, language]);
  return null;
}
