import { createClient, type GenericCtx } from '@convex-dev/better-auth';
import { convex } from '@convex-dev/better-auth/plugins';
import { betterAuth } from 'better-auth/minimal';
import { anonymous } from 'better-auth/plugins/anonymous';
import { oneTimeToken } from 'better-auth/plugins/one-time-token';
import { expo } from '@better-auth/expo';
import { makeFunctionReference } from 'convex/server';
import { components, type DataModel } from './functions';
import authConfig from './auth.config';

export const authComponent = createClient<DataModel>(components.betterAuth);
export const createAuth = (ctx: GenericCtx<DataModel>) =>
  betterAuth({
    baseURL: `${process.env.CONVEX_SITE_URL}/api/auth`,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: [
      process.env.PROOF_ORIGIN!,
      ...(process.env.PROOF_NATIVE_ORIGINS ? JSON.parse(process.env.PROOF_NATIVE_ORIGINS) : []),
    ],
    telemetry: { enabled: false },
    database: authComponent.adapter(ctx),
    // Test-only substitute for exercising anonymous plugin callbacks. This does
    // NOT prove Google/Apple OAuth, and is never mounted in the real app.
    emailAndPassword: { enabled: true },
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    plugins: [
      expo(),
      // Evaluate the supported primitive; the harness explicitly demonstrates
      // why it is insufficient as the complete web-to-app transfer protocol.
      oneTimeToken({ storeToken: 'hashed', expiresIn: 3 }),
      anonymous({
        // The default deletes the source before a client can confirm durable
        // destination credentials. Keep the authenticated source usable if the
        // response is lost. Session/deletion policy still needs pilot proof.
        disableDeleteAnonymousUser: true,
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          if (!('runMutation' in ctx)) throw new Error('Link requires mutation context.');
          await ctx.runMutation(makeFunctionReference<'mutation'>('identity:link'), {
            source: anonymousUser.user.id,
            target: newUser.user.id,
          });
        },
      }),
      convex({ authConfig }),
    ],
  });
