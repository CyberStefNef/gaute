import { useTranslation } from '@/lib/language';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { usePathname } from 'expo-router';
import { Linking, Platform, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { readState, writeState } from './storage';
import {
  AnalyticsSession,
  CONSENT_KEY,
  currentConsent,
  cloudAnalyticsConfigured,
  NOTICE_VERSION,
  type Consent,
} from './analytics-policy';
import { createAnalyticsClient } from './analytics-client';
import { subscribeFeatures } from './analytics-events';
import { SHARED_BASE_URL } from './shared-protocol';

const key = process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim() ?? '';
export const privacyEmail = process.env.EXPO_PUBLIC_PRIVACY_EMAIL?.trim() ?? '';
const retentionNotice = process.env.EXPO_PUBLIC_POSTHOG_RETENTION_NOTICE?.trim() ?? '';
const configured = cloudAnalyticsConfigured(key, process.env.EXPO_PUBLIC_POSTHOG_ENABLED);

type AnalyticsContextValue = {
  consent: Consent | null;
  ready: boolean;
  configured: boolean;
  busy: boolean;
  error: string;
  choose: (choice: Consent['choice']) => Promise<void>;
};
const Context = createContext<AnalyticsContextValue | null>(null);
export function useAnalyticsConsent() {
  const value = useContext(Context);
  if (!value) throw new Error('AnalyticsProvider is required');
  return value;
}

export function AnalyticsProvider({ children }: { children: React.ReactNode }) {
  const [consent, setConsent] = useState<Consent | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [session] = useState(
    () => new AnalyticsSession((allowed) => createAnalyticsClient(key, allowed)),
  );
  const pathname = usePathname();
  const path = useRef(pathname);
  const revision = useRef(0);
  const choosing = useRef(false);

  useEffect(() => {
    path.current = pathname;
    session.screen(pathname);
  }, [pathname, session]);
  useEffect(() => subscribeFeatures((event) => session.feature(event)), [session]);

  useEffect(() => {
    let mounted = true;
    async function load() {
      const request = ++revision.current;
      session.stop();
      try {
        const stored = await readState<unknown>(CONSENT_KEY);
        if (mounted && request === revision.current) setConsent(currentConsent(stored));
      } catch {
        if (mounted && request === revision.current) {
          setConsent(null);
          setError('Your privacy preference could not be read. Analytics is off.');
        }
      } finally {
        if (mounted) setReady(true);
      }
    }
    void load();
    // A withdrawal in another browser tab stops this tab before its stored state is reloaded.
    const storageChanged = (event: StorageEvent) => {
      if (event.key === 'pils:' + CONSENT_KEY || event.key === null) void load();
    };
    if (Platform.OS === 'web') window.addEventListener('storage', storageChanged);
    return () => {
      mounted = false;
      session.stop();
      if (Platform.OS === 'web') window.removeEventListener('storage', storageChanged);
    };
  }, [session]);

  useEffect(() => {
    const analytics = session;
    if (!configured || !ready || consent?.choice !== 'accepted') {
      analytics.stop();
      return;
    }
    let cancelled = false;
    void analytics
      .start(consent)
      .then(() => {
        if (!cancelled) analytics.screen(path.current);
      })
      .catch(() => {
        if (!cancelled) {
          analytics.stop();
          setError('Analytics is unavailable. You can keep using Gaute.');
        }
      });
    return () => {
      cancelled = true;
      analytics.stop();
    };
  }, [consent, ready, session]);

  useEffect(() => {
    if (!consent) return;
    const interval = setInterval(() => {
      if (!currentConsent(consent)) {
        session.stop();
        setConsent(null);
      }
    }, 60_000);
    return () => clearInterval(interval);
  }, [consent, session]);

  async function choose(choice: Consent['choice']) {
    if (choosing.current) return;
    choosing.current = true;
    revision.current++;
    session.stop();
    setBusy(true);
    setError('');
    const next: Consent = { version: NOTICE_VERSION, choice, updatedAt: Date.now() };
    // Do not start collection unless the choice was successfully saved on this device.
    setConsent(null);
    try {
      await writeState(CONSENT_KEY, next);
      setConsent(next);
    } catch {
      setError(
        'Your choice could not be saved. Analytics is off for this visit. Please retry before closing the app.',
      );
    } finally {
      choosing.current = false;
      setBusy(false);
    }
  }

  return (
    <Context.Provider value={{ consent, ready, configured, busy, error, choose }}>
      <View className="flex-1">{children}</View>
    </Context.Provider>
  );
}

export function AnalyticsNotice() {
  const { t } = useTranslation();
  return (
    <>
      <Text className="mt-3 text-sm leading-6">
        {t(
          'Optional anonymous usage analytics via PostHog (EU). No names, GPS, notes or ratings. All features work without it. Withdraw anytime to stop future collection.',
        )}
      </Text>
      <Button
        variant="link"
        className="mt-2 self-start"
        onPress={() => void Linking.openURL(SHARED_BASE_URL + '/privacy.html')}
      >
        <Text>{t('Privacy policy')}</Text>
      </Button>
      {!!retentionNotice && (
        <Text className="mt-3 text-sm leading-6">
          {t('Event retention:')} {retentionNotice}
        </Text>
      )}
      {!!privacyEmail && (
        <Text selectable className="mt-3 text-sm leading-6">
          {t('Privacy requests:')} {privacyEmail}
        </Text>
      )}
    </>
  );
}

export function AnalyticsSettings() {
  const { t } = useTranslation();
  const { consent, ready, configured, busy, error, choose } = useAnalyticsConsent();
  return (
    <View className="gap-3 border-b border-border py-5">
      <Text accessibilityRole="header" className="font-semibold">
        {t('Privacy & analytics')}
      </Text>
      <Text className="mt-2 text-sm">
        {!configured
          ? t('Analytics unavailable')
          : consent?.choice === 'accepted'
            ? t('Analytics on')
            : t('Analytics off')}
      </Text>
      {configured && <AnalyticsNotice />}
      {configured && (
        <View className="flex-row flex-wrap gap-3">
          <Button
            variant="outline"
            disabled={!ready || busy || consent?.choice === 'accepted'}
            onPress={() => void choose('accepted')}
          >
            <Text>{t('Allow analytics')}</Text>
          </Button>
          <Button
            variant="outline"
            disabled={!ready || busy || consent?.choice === 'declined'}
            onPress={() => void choose('declined')}
          >
            <Text>
              {consent?.choice === 'accepted' ? t('Withdraw consent') : t('Decline analytics')}
            </Text>
          </Button>
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="mt-3 text-sm">
          {t(error)}
        </Text>
      )}
    </View>
  );
}
