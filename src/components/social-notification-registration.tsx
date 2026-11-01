import { useEffect } from 'react';
import { AppState } from 'react-native';
import { makeFunctionReference } from 'convex/server';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { supportsPush, pushToken, observePushTokenChanges } from '@/lib/notifications';
import type { DevicePushToken } from 'expo-notifications';
export function SocialNotificationRegistration() {
  const { backend } = useSocial(),
    { language } = useTranslation();
  const preference = useSocialQuery(
    makeFunctionReference<'query'>('socialNotifications:preference'),
    {},
  );
  const enabled = Boolean(preference.data?.deviceEnabled);
  useEffect(() => {
    if (!backend || !supportsPush || !enabled) return;
    let active = true,
      flight = Promise.resolve();
    const refresh = (deviceToken?: DevicePushToken) =>
      (flight = flight.then(async () => {
        if (!active) return;
        try {
          const token = await pushToken(false, deviceToken);
          if (!active) return;
          if (token)
            await backend.mutation(
              makeFunctionReference<'mutation'>('socialNotifications:register'),
              { token, language },
            );
          else
            await backend.mutation(
              makeFunctionReference<'mutation'>('socialNotifications:disable'),
              {},
            );
        } catch {
          /* Retain the last registration while offline; never request OS permission in the background. */
        }
      }));
    void refresh();
    const stop = observePushTokenChanges((token) => void refresh(token)),
      sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
    return () => {
      active = false;
      stop();
      sub.remove();
    };
  }, [backend, enabled, language]);
  return null;
}
