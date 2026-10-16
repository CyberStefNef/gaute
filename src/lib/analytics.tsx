import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {usePathname} from 'expo-router';
import {Platform, ScrollView, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Text} from '@/components/ui/text';
import {Button} from '@/components/ui/button';
import {readState, writeState} from './storage';
import {AnalyticsSession, CONSENT_KEY, currentConsent, cloudAnalyticsConfigured, NOTICE_VERSION, type Consent} from './analytics-policy';
import {createAnalyticsClient} from './analytics-client';
import {subscribeFeatures} from './analytics-events';

const key = process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim() ?? '';
export const privacyEmail = process.env.EXPO_PUBLIC_PRIVACY_EMAIL?.trim() ?? '';
const retentionNotice = process.env.EXPO_PUBLIC_POSTHOG_RETENTION_NOTICE?.trim() ?? '';
const configured = cloudAnalyticsConfigured(key, process.env.EXPO_PUBLIC_POSTHOG_ENABLED);

type AnalyticsContextValue = {
  consent: Consent | null; ready: boolean; configured: boolean; busy: boolean; error: string;
  choose: (choice: Consent['choice']) => Promise<void>;
};
const Context = createContext<AnalyticsContextValue | null>(null);
export function useAnalyticsConsent() {
  const value = useContext(Context);
  if (!value) throw new Error('AnalyticsProvider is required');
  return value;
}

export function AnalyticsProvider({children}: {children: React.ReactNode}) {
  const [consent, setConsent] = useState<Consent | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [session] = useState(() => new AnalyticsSession(allowed => createAnalyticsClient(key, allowed)));
  const pathname = usePathname();
  const path = useRef(pathname);
  const revision = useRef(0);
  const choosing = useRef(false);

  useEffect(() => { path.current = pathname; session.screen(pathname); }, [pathname, session]);
  useEffect(() => subscribeFeatures(event => session.feature(event)), [session]);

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
    if (!configured || !ready || consent?.choice !== 'accepted') { analytics.stop(); return; }
    let cancelled = false;
    void analytics.start(consent).then(() => {
      if (!cancelled) analytics.screen(path.current);
    }).catch(() => {
      if (!cancelled) { analytics.stop(); setError('Analytics is unavailable. You can keep using Gaute.'); }
    });
    return () => { cancelled = true; analytics.stop(); };
  }, [consent, ready, session]);

  useEffect(() => {
    if (!consent) return;
    const interval = setInterval(() => {
      if (!currentConsent(consent)) { session.stop(); setConsent(null); }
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
    const next: Consent = {version: NOTICE_VERSION, choice, updatedAt: Date.now()};
    // Do not start collection unless the choice was successfully saved on this device.
    setConsent(null);
    try { await writeState(CONSENT_KEY, next); setConsent(next); }
    catch { setError('Your choice could not be saved. Analytics is off for this visit. Please retry before closing the app.'); }
    finally { choosing.current = false; setBusy(false); }
  }

  return <Context.Provider value={{consent, ready, configured, busy, error, choose}}>
    <View className="flex-1">{children}<ConsentPopover/></View>
  </Context.Provider>;
}

export function AnalyticsNotice() {
  return <>
    <Text className="mt-3 text-sm leading-6">With your permission, Gaute uses anonymous PostHog events to understand screen use, route planning, adding beers, shared groups and sharing outcomes. Events go to PostHog’s EU service in Frankfurt, Germany. No person profiles are created, and no names or email addresses are sent. The legal basis is your consent.</Text>
    <Text className="mt-3 text-sm leading-6">{Platform.OS === 'web' ? 'Web analytics uses PostHog’s cookieless mode. It uses the network IP address and browser user agent transiently to calculate a daily measurement hash on PostHog’s servers, then strips the IP before storing events. No analytics identifier is saved in cookies or browser storage.' : 'The installed app uses random analytics identifiers in memory only. They reset when the app restarts or you withdraw consent; events use a placeholder IP and IP geolocation is disabled.'}</Text>
    <Text className="mt-3 text-sm leading-6">We exclude GPS coordinates, venue IDs, searches, notes, ratings and shared-group links. Automatic click tracking and session recordings are disabled. Only your consent choice, notice version and its date are saved on this device; we ask again after 180 days. Device statistics has a separate optional setting.</Text>
    <Text className="mt-3 text-sm leading-6">PostHog receives your IP address to deliver network requests. Withdrawing consent stops future collection and discards unsent events; it does not erase events already sent. PostHog’s project policy determines event retention. You can use every feature without analytics and may complain to Datatilsynet or your local data protection authority.</Text>
    {!!retentionNotice && <Text className="mt-3 text-sm leading-6">Event retention: {retentionNotice}</Text>}
    {!!privacyEmail && <Text selectable className="mt-3 text-sm leading-6">Privacy requests: {privacyEmail}. Because analytics identifiers reset, we may be unable to link earlier events to you.</Text>}
  </>;
}

export function AnalyticsSettings() {
  const {consent, ready, configured, busy, error, choose} = useAnalyticsConsent();
  return <View className="mt-4 rounded-2xl border border-border bg-white p-5">
    <Text className="text-lg font-bold">Privacy & analytics</Text>
    <Text className="mt-2 text-sm">{!configured ? 'Optional analytics is not enabled in this release.' : consent?.choice === 'accepted' ? 'Optional analytics is on.' : 'Optional analytics is off.'}</Text>
    {configured && <AnalyticsNotice/>}
    {configured && <View className="mt-4 gap-3">
      <Button variant="outline" disabled={!ready || busy || consent?.choice === 'accepted'} onPress={() => void choose('accepted')}><Text>Allow analytics</Text></Button>
      <Button variant="outline" disabled={!ready || busy || consent?.choice === 'declined'} onPress={() => void choose('declined')}><Text>{consent?.choice === 'accepted' ? 'Withdraw consent' : 'Decline analytics'}</Text></Button>
    </View>}
    {!!error && <Text accessibilityRole="alert" className="mt-3 text-sm">{error}</Text>}
  </View>;
}

function ConsentPopover() {
  const {consent, ready, configured, busy, error, choose} = useAnalyticsConsent();
  const [details, setDetails] = useState(false);
  if (!configured || !ready || consent) return null;
  return <SafeAreaView
    edges={['bottom', 'left', 'right']}
    pointerEvents="box-none"
    style={{position: 'absolute', bottom: 60, left: 12, right: 12, zIndex: 100}}
  >
    <View role="dialog" accessibilityLabel="Analytics preference" className="gap-2 rounded-2xl border border-border bg-card p-3 shadow-lg" style={{maxWidth: 360, width: '100%', alignSelf: 'center'}}>
      <Text className="text-sm leading-5">Allow anonymous usage analytics via PostHog EU? Optional; change anytime in Settings.</Text>
      {details && <ScrollView style={{maxHeight: 180, flexGrow: 0}}><AnalyticsNotice/></ScrollView>}
      <View className="flex-row gap-2">
        <Button size="sm" variant="outline" className="flex-1" disabled={busy} onPress={() => void choose('declined')}><Text>Decline</Text></Button>
        <Button size="sm" variant="outline" className="flex-1" disabled={busy} onPress={() => void choose('accepted')}><Text>Allow</Text></Button>
        <Button size="sm" variant="link" accessibilityLabel="Privacy details" accessibilityState={{expanded: details}} onPress={() => setDetails(!details)}><Text>{details ? 'Hide' : 'Details'}</Text></Button>
      </View>
      {!!error && <Text accessibilityRole="alert" className="text-sm">{error}</Text>}
    </View>
  </SafeAreaView>;
}
