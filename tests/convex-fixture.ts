import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { SharedQueue } from '../convex/model';
import { internalAction } from '../convex/_generated/server';
import { v } from 'convex/values';

// Real day-long expiry timers must not keep the unit-test worker alive. Fake
// timers still replace this wrapper and execute the actual scheduled mutations.
const originalSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((callback: () => void, delay?: number, ...args: unknown[]) => {
  const timer = originalSetTimeout(callback, delay, ...args);
  if (Number(delay) > 60_000) (timer as unknown as NodeJS.Timeout).unref();
  return timer;
}) as typeof setTimeout;

export function database(transactionLimits = false) {
  const t = convexTest({
    schema,
    transactionLimits,
    modules: {
      '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
      '../convex/groups.ts': () => import('../convex/groups'),
      '../convex/groupHarness.ts': () => import('./group-harness'),
      '../convex/groupPrivacy.ts': () => import('../convex/groupPrivacy'),
      '../convex/games.ts': () => import('../convex/games'),
      '../convex/gameCatalogueStore.ts': () => import('../convex/gameCatalogueStore'),
      '../convex/moderation.ts': () => import('../convex/moderation'),
      '../convex/push.ts': () => import('../convex/push'),
      // Provider HTTP runs in the separate real-worker fault proof. Domain tests
      // inspect queued work and must never contact an external calendar provider.
      '../convex/identityMerge.ts': async () => ({
        tick: internalAction({ args: { id: v.id('identityMerges') }, handler: async () => null }),
      }),
      '../convex/calendarDelivery.ts': async () => ({
        deliver: internalAction({
          args: { id: v.id('calendarEntries') },
          handler: async () => null,
        }),
      }),
      '../convex/calendarAuth.ts': async () => ({
        revoke: internalAction({
          args: { id: v.id('calendarRevocations') },
          handler: async () => null,
        }),
        cleanupSetup: internalAction({
          args: { id: v.id('calendarConsents') },
          handler: async () => null,
        }),
      }),
      '../convex/socialPushDelivery.ts': async () => ({
        deliver: internalAction({
          args: { id: v.id('socialPushJobs') },
          handler: async () => null,
        }),
      }),
      '../convex/pushDelivery.ts': async () => ({
        deliver: internalAction({
          args: { id: v.id('pushDeliveries') },
          handler: async () => null,
        }),
      }),
    },
  });
  const methods = [
    'create',
    'prepareCreate',
    'get',
    'apply',
    'member',
    'prepareJoin',
    'paymentRounds',
    'ratings',
    'routes',
    'viewShare',
    'resolveId',
    'comeHere',
    'notifications',
    'presence',
    'safety',
    'deleteMembership',
    'lifecycle',
  ] as const;
  const snapshotMethods = [
    'apply',
    'paymentRounds',
    'ratings',
    'routes',
    'comeHere',
    'notifications',
    'presence',
  ] as const;
  type SnapshotMethod = (typeof snapshotMethods)[number];
  const queue = Object.fromEntries(
    methods.map((name) => [
      name,
      async (...args: unknown[]) => {
        const run = () =>
          t.run(async (ctx) => {
            const service = new SharedQueue(ctx);
            const result = await (
              service[name] as (...values: unknown[]) => Promise<unknown>
            ).apply(service, args);
            if ((snapshotMethods as readonly string[]).includes(name))
              return service.get(
                args[0] as string,
                (name === 'comeHere' ? args[1] : args[2]) as
                  | { memberToken?: string; adminToken?: string }
                  | undefined,
              );
            return result;
          });
        let result = await run();
        while (name === 'deleteMembership' && (result as { pending?: boolean }).pending === true)
          result = await run();
        return result;
      },
    ]),
  ) as Omit<Pick<SharedQueue, (typeof methods)[number]>, SnapshotMethod> & {
    [K in SnapshotMethod]: (
      ...args: Parameters<SharedQueue[K]>
    ) => Promise<Awaited<ReturnType<SharedQueue['get']>>>;
  };
  return {
    queue,
    t,
    close() {},
    stored: () => t.run((ctx) => ctx.db.query('groups').collect()),
    seedVenue: (key: string, name: string) =>
      t.run((ctx) => ctx.db.insert('venues', { key, name })),
  };
}
