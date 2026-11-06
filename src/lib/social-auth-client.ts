import { createAuthClient } from 'better-auth/react';
import { anonymousClient } from 'better-auth/client/plugins';
import { convexClient } from '@convex-dev/better-auth/client/plugins';
import { expoClient } from '@better-auth/expo/client';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { verifiedAuthStorage } from './social-auth-storage';
import { identityStorageLock } from './identity-storage-lock';
import { createSocialAuthRuntime } from './social-auth-runtime';

export function createSocialAuth(address: string) {
  const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const storage = verifiedAuthStorage({
    getItem: (key) => SecureStore.getItem(key),
    setItem: (key, value) => SecureStore.setItem(key, value, options),
    getItemAsync: (key) => SecureStore.getItemAsync(key),
    setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, options),
  });
  const rawScheme = Constants.expoConfig?.scheme;
  const scheme = Array.isArray(rawScheme) ? rawScheme[0] : rawScheme;
  if (!scheme) throw Error('Social authentication requires an application scheme.');
  const auth = createAuthClient({
    baseURL: `${address}/convex-http/api/auth`,
    fetchOptions: { timeout: 12000, retry: 0 },
    plugins: [
      anonymousClient(),
      expoClient({ scheme, storagePrefix: 'gaute-social', storage, disableCache: true }),
      convexClient(),
    ],
  });
  const runtime = createSocialAuthRuntime(address, {
    getSession: () => auth.getSession({ query: { disableCookieCache: true } }),
    createAnonymousSession: async () => {
      const result = await auth.signIn.anonymous();
      storage.assertHealthy();
      if (result.error) throw Error('Guest session unavailable.');
    },
    recover: async (provider) => {
      const session = await auth.getSession({ query: { disableCookieCache: true } });
      if (session.error) throw Error('Your existing session could not be verified.');
      const request = { provider, callbackURL: '/identity-settings' };
      const result =
        session.data && !session.data.user.isAnonymous
          ? await auth.linkSocial(request)
          : await auth.signIn.social(request);
      if (result.error)
        throw Error('Account authorization was not completed. Your profiles are preserved.');
    },
    token: async () => {
      const result = await auth.convex.token();
      storage.assertHealthy();
      if (result.error || !result.data?.token) throw Error('Session unavailable.');
      return result.data.token;
    },
    // Better Auth 1.7: the Expo cookie read is asynchronous.
    hasCredential: async () => Boolean(await auth.getCookie()),
    assertHealthy: () => storage.assertHealthy(),
  });
  return {
    ...runtime,
    connect: () => identityStorageLock('gaute-social-identity', () => runtime.connect()),
    explicitPairDestination: () =>
      identityStorageLock('gaute-social-identity', () => runtime.explicitPairDestination()),
  };
}
