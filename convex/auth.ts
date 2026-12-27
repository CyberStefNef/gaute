import { createClient, type GenericCtx } from '@convex-dev/better-auth';
import { convex } from '@convex-dev/better-auth/plugins';
import { expo } from '@better-auth/expo';
import { betterAuth } from 'better-auth/minimal';
import { anonymous } from 'better-auth/plugins/anonymous';
import { makeFunctionReference } from 'convex/server';
import { components } from './_generated/api';
import type { DataModel } from './_generated/dataModel';
import authConfig from './auth.config';

export const authComponent = createClient<DataModel>(components.betterAuth);
export function assertNotRestoring() {
  if (process.env.GAUTE_RESTORE_MODE === '1')
    throw Error('Private data restoration is in progress.');
}
/**
 * The public address of the HTTP actions. Hosted deployments cannot change
 * CONVEX_SITE_URL, while installed apps keep using the address on gaute.beer.
 */
export const publicSite = () => process.env.GAUTE_PUBLIC_SITE_URL || process.env.CONVEX_SITE_URL;
export function createAuth(ctx: GenericCtx<DataModel>) {
  assertNotRestoring();
  const site = publicSite();
  const origin = process.env.GAUTE_SOCIAL_WEB_ORIGIN;
  if (!site || !origin || !process.env.BETTER_AUTH_SECRET)
    throw Error('Social authentication is not configured.');
  return betterAuth({
    baseURL: `${site}/api/auth`,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: [origin, 'gaute://', 'gaute-dev://'],
    telemetry: { enabled: false },
    rateLimit: {
      enabled: process.env.GAUTE_AUTH_RATE_LIMIT !== '0',
      storage: 'database',
      window: 60,
      max: 120,
      customRules: {
        '/sign-in/anonymous': { window: 60, max: 20 },
        // Sync can request tokens in bursts. Better Auth resets after an idle
        // interval, so use a short window for this existing-session endpoint.
        '/convex/token': { window: 10, max: 600 },
        '/convex/jwks': false,
      },
    },
    database: authComponent.adapter(ctx),
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    account: { accountLinking: { disableImplicitLinking: true, allowDifferentEmails: true } },
    socialProviders: {
      ...(process.env.GAUTE_IDENTITY_GOOGLE_CLIENT_ID &&
      process.env.GAUTE_IDENTITY_GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: process.env.GAUTE_IDENTITY_GOOGLE_CLIENT_ID,
              clientSecret: process.env.GAUTE_IDENTITY_GOOGLE_CLIENT_SECRET,
              scope: ['openid', 'email'],
              disableDefaultScope: true,
            },
          }
        : {}),
      ...(process.env.GAUTE_IDENTITY_APPLE_CLIENT_ID &&
      process.env.GAUTE_IDENTITY_APPLE_CLIENT_SECRET
        ? {
            apple: {
              clientId: process.env.GAUTE_IDENTITY_APPLE_CLIENT_ID,
              clientSecret: process.env.GAUTE_IDENTITY_APPLE_CLIENT_SECRET,
            },
          }
        : {}),
    },
    // Recovery providers are configured separately from calendar consent.
    // No email/password registration or mandatory provider connection.
    plugins: [
      expo(),
      anonymous({
        disableDeleteAnonymousUser: true,
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          if (!('runMutation' in ctx)) throw Error('Link requires mutation context.');
          await ctx.runMutation(makeFunctionReference<'mutation'>('people:linkRecoveryUsers'), {
            source: anonymousUser.user.id,
            sourceSession: anonymousUser.session.id,
            target: newUser.user.id,
            targetSession: newUser.session.id,
          });
        },
      }),
      convex({ authConfig }),
    ],
  });
}
