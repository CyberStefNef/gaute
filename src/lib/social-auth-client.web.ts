import { createAuthClient } from 'better-auth/react';
import { anonymousClient } from 'better-auth/client/plugins';
import { convexClient } from '@convex-dev/better-auth/client/plugins';
import { createSocialAuthRuntime } from './social-auth-runtime';
import { SocialCredentialStorageError } from './social-auth-storage';

export function createSocialAuth(address: string) {
  const auth = createAuthClient({
    baseURL: `${address}/convex-http/api/auth`,
    fetchOptions: { timeout: 12000, retry: 0, credentials: 'include' },
    plugins: [anonymousClient(), convexClient()],
  });
  const runtime = createSocialAuthRuntime(address, {
    getSession: () => auth.getSession({ query: { disableCookieCache: true } }),
    createAnonymousSession: async () => {
      const result = await auth.signIn.anonymous();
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
      if (result.error || !result.data?.token) throw Error('Session unavailable.');
      return result.data.token;
    },
    // HttpOnly credentials remain in the browser. Ask the server; never copy
    // cookies, refresh grants or JWTs into localStorage.
    hasCredential: () => true,
    assertHealthy: () => {},
  });
  return {
    ...runtime,
    explicitPairDestination: async () => {
      if (!navigator.locks) throw new SocialCredentialStorageError();
      return navigator.locks.request('gaute-social-identity', () =>
        runtime.explicitPairDestination(),
      );
    },
    connect: async () => {
      if (!navigator.locks) throw new SocialCredentialStorageError();
      // Serialize across tabs as well as within this coordinator. Without this,
      // two fresh tabs could both start the non-idempotent guest creation call.
      return navigator.locks.request('gaute-social-identity', () => runtime.connect());
    },
  };
}
