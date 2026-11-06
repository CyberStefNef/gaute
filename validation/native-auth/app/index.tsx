import { useEffect, useState } from 'react';
import { Button, ScrollView, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { createAuthClient } from 'better-auth/react';
import { anonymousClient } from 'better-auth/client/plugins';
import { expoClient } from '@better-auth/expo/client';
import { convexClient } from '@convex-dev/better-auth/client/plugins';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { verifiedAuthStorage } from '../../../src/lib/social-auth-storage';
import {
  createGuestSessionCoordinator,
  type GuestSessionState,
} from '../../../src/lib/social-session';

const origin = Constants.expoConfig?.extra?.proofOrigin as string;
const runId = Constants.expoConfig?.extra?.proofRunId as string;
const prefix = `gaute-proof-${runId}`;
// Public checkpoint/history is distinct from the OS credential vault.
const planKey = `${prefix}.local-plan`;
if (!Storage.getItemSync(planKey)) Storage.setItemSync(planKey, 'Friday at 19:00');

function runtime({ offline = false, failWrite = false } = {}) {
  const storagePrefix = failWrite ? `${prefix}-failed-write` : prefix;
  const checkpointKey = `${storagePrefix}.identity`;
  const vault = verifiedAuthStorage({
    getItem: (key) => SecureStore.getItem(key),
    setItem: (key, value) => {
      if (failWrite) throw Error('Synthetic denied credential write');
      SecureStore.setItem(key, value);
    },
    getItemAsync: (key) => SecureStore.getItemAsync(key),
    setItemAsync: async (key, value) => {
      if (failWrite) throw Error('Synthetic denied credential write');
      await SecureStore.setItemAsync(key, value);
    },
  });
  const auth = createAuthClient({
    baseURL: `${origin}/convex-http/api/auth`,
    fetchOptions: {
      retry: 0,
      timeout: 8000,
      customFetchImpl: (input, init) => {
        if (offline) return Promise.reject(Error('Synthetic unavailable network'));
        return fetch(input, init);
      },
    },
    plugins: [
      anonymousClient(),
      expoClient({
        scheme: 'gaute-strava-proof',
        storagePrefix,
        storage: vault,
        disableCache: true,
      }),
      convexClient(),
    ],
  });
  async function client() {
    const result = await auth.convex.token();
    vault.assertHealthy();
    if (result.error || !result.data?.token) throw Error('Authentication unavailable');
    const convex = new ConvexHttpClient(origin, { logger: false });
    convex.setAuth(result.data.token);
    return convex;
  }
  const coordinator = createGuestSessionCoordinator({
    readCheckpoint: async () => {
      const saved = Storage.getItemSync(checkpointKey);
      return saved === null ? null : JSON.parse(saved);
    },
    writeCheckpoint: async (value) => Storage.setItemSync(checkpointKey, JSON.stringify(value)),
    hasCredential: async () => Boolean(await auth.getCookie()),
    assertCredentialStorage: () => vault.assertHealthy(),
    getSession: async () => {
      const result = await auth.getSession({ query: { disableCookieCache: true } });
      vault.assertHealthy();
      if (result.error) throw Error('Session unavailable');
      return result.data ? { userId: result.data.user.id } : null;
    },
    createAnonymousSession: async () => {
      const result = await auth.signIn.anonymous();
      vault.assertHealthy();
      if (result.error) throw Error('Guest session unavailable');
    },
    ensureOwner: async () =>
      (await client()).mutation(makeFunctionReference<'mutation'>('identity:ensure'), {}),
  });
  return {
    connect: () => coordinator.connect(),
    read: async (personId: string) =>
      (await client()).query(makeFunctionReference<'query'>('identity:read'), { personId }),
  };
}

const messages = {
  storage: 'Credentials were not saved. Local plans are available.',
  connection: 'Connection unavailable. Local plans are available.',
  'credentials-lost':
    'Saved credentials are missing. Your previous identity has not been replaced.',
  'session-ended': 'The session ended. Your previous identity has not been replaced.',
  'creation-interrupted': 'Guest creation was interrupted. No replacement was created.',
  'deletion-requested': 'Deletion has started; this identity cannot be reopened.',
  'identity-changed': 'Identity changed. An explicit switch or merge is required.',
};

export default function NativeAuthProof() {
  const [state, setState] = useState<GuestSessionState>();
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [note, setNote] = useState('');
  const [fault, setFault] = useState('');
  async function connect(blockNetwork = offline) {
    setBusy(true);
    try {
      setState(await runtime({ offline: blockNetwork }).connect());
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void connect(false);
    // A single run uses the disposable backend embedded in this proof manifest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>Gaute native session proof</Text>
      <Text>Local validation · synthetic data · no release</Text>
      <View style={styles.card}>
        <Text style={styles.heading}>Local plan: {Storage.getItemSync(planKey)}</Text>
        <Text>This stays available when authentication fails.</Text>
      </View>
      <Text selectable>Run: {runId}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.heading}>
        {busy ? 'Checking session…' : state?.status || 'Not connected'}
      </Text>
      {state?.status === 'active' ? (
        <>
          <Text selectable>Person: {state.personId}</Text>
          <Text selectable>Auth user: {state.userId}</Text>
        </>
      ) : state ? (
        <Text>{messages[state.reason]}</Text>
      ) : null}
      <Button title="Check saved session" disabled={busy} onPress={() => void connect()} />
      <Button
        title={offline ? 'Restore test connection' : 'Simulate unavailable auth'}
        disabled={busy}
        onPress={() => {
          setOffline(!offline);
          void connect(!offline);
        }}
      />
      <Button
        title="Read private test memory"
        disabled={busy || state?.status !== 'active'}
        onPress={() => {
          if (state?.status !== 'active') return;
          void runtime()
            .read(state.personId)
            .then((value) => setNote(value.note))
            .catch(() => setNote('Private memory is unavailable.'));
        }}
      />
      <Text accessibilityLiveRegion="polite">{note}</Text>
      <Button
        title="Test denied credential write"
        disabled={busy}
        onPress={() => {
          setBusy(true);
          void runtime({ failWrite: true })
            .connect()
            .then((value) =>
              setFault(
                `${value.status}: ${'reason' in value ? value.reason : 'unexpected success'}`,
              ),
            )
            .finally(() => setBusy(false));
        }}
      />
      <Text accessibilityLiveRegion="polite">{fault}</Text>
      <Button
        title="Remove this test session credential"
        disabled={busy}
        onPress={() => {
          void SecureStore.deleteItemAsync(`${prefix}_cookie`).then(() => connect());
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, paddingTop: 64, paddingBottom: 48, gap: 18, backgroundColor: '#fff' },
  title: { fontSize: 26, fontWeight: '700', color: '#173326' },
  heading: { fontSize: 18, fontWeight: '600', color: '#173326' },
  card: { backgroundColor: '#eef5f0', padding: 16, borderRadius: 12, gap: 8 },
});
