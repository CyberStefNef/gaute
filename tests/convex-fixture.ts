import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { SharedQueue } from '../convex/model';
import { internalAction } from '../convex/_generated/server';
import { v } from 'convex/values';

export function database(transactionLimits = false) {
  const t = convexTest({
    schema,
    transactionLimits,
    modules: {
      '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
      '../convex/groups.ts': () => import('../convex/groups'),
      '../convex/moderation.ts': () => import('../convex/moderation'),
      '../convex/push.ts': () => import('../convex/push'),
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
