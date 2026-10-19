import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { SharedQueue } from '../convex/model';
import { internalAction } from '../convex/_generated/server';
import { v } from 'convex/values';

export function database() {
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/groups.ts': () => import('../convex/groups'),
    '../convex/push.ts': () => import('../convex/push'),
    '../convex/pushDelivery.ts': async () => ({
      deliver: internalAction({ args: { id: v.id('pushDeliveries') }, handler: async () => null }),
    }),
  });
  const methods = [
    'create',
    'get',
    'apply',
    'member',
    'paymentRounds',
    'ratings',
    'routes',
    'viewShare',
    'resolveId',
    'comeHere',
    'notifications',
    'presence',
  ] as const;
  const queue = Object.fromEntries(
    methods.map((name) => [
      name,
      (...args: unknown[]) =>
        t.run((ctx) => {
          const service = new SharedQueue(ctx);
          return (service[name] as (...values: unknown[]) => Promise<unknown>).apply(service, args);
        }),
    ]),
  ) as Pick<SharedQueue, (typeof methods)[number]>;
  return {
    queue,
    t,
    close() {},
    stored: () => t.run((ctx) => ctx.db.query('groups').collect()),
    seedVenue: (key: string, name: string) =>
      t.run((ctx) => ctx.db.insert('venues', { key, name })),
  };
}
