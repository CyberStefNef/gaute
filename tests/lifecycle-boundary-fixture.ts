import { ConvexError } from 'convex/values';
import { groupApi } from './group-harness';
import { type GroupMethod } from '../src/lib/group-client';
import { createGroupBackend } from './group-http-backend';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';
import { database } from './convex-fixture';

export const lifecyclePushToken = 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
export const lifecycleNextPushToken = 'ExpoPushToken[bbbbbbbbbbbbbbbbbbbbbb]';
type Database = ReturnType<typeof database>;
type Host = Awaited<ReturnType<Database['queue']['create']>>;
type Friend = Awaited<ReturnType<Database['queue']['member']>>;
export type LifecycleFault = 'before request' | 'mutation response' | 'snapshot query';

/** Production HTTP client and registered mutations with observable boundary faults. */
export async function lifecycleHarness(
  setup?: (db: Database, host: Host, friend: Friend) => Promise<Partial<SharedSession> | void>,
) {
  const db = database();
  const host = await db.queue.create('Host');
  const friend = await db.queue.member(host.token, { name: 'Friend' });
  await db.seedVenue('bar', 'Bar');
  await db.seedVenue('other', 'Other');
  const extra = await setup?.(db, host, friend);
  const state = new Map<string, unknown>([
    [
      'convexSession',
      {
        ...host,
        snapshot: await db.queue.get(host.token, host),
        baseUrl: SHARED_BASE_URL,
        installationId: 'lifecycle-device',
        memberName: 'Host',
        outbox: [],
        ...extra,
      } satisfies SharedSession,
    ],
  ]);
  let fault: LifecycleFault | undefined;
  let faultAction: string | undefined;
  let mutationSeen = false;
  let failSaveAt: number | undefined;
  let sessionSaves = 0;
  let hold: (() => Promise<void>) | undefined;
  let holdSave: (() => Promise<void>) | undefined;
  const requests: { method: GroupMethod; input: unknown }[] = [];
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const method = body.path.slice('groupHarness:'.length) as GroupMethod;
    const args = body.args[0];
    const matches = !faultAction || args.input?.action === faultAction;
    if ((fault === 'before request' && matches) || (fault === 'snapshot query' && mutationSeen)) {
      fault = undefined;
      throw new TypeError('Injected connection failure');
    }
    requests.push({ method, input: args.input });
    let value;
    try {
      value =
        method === 'snapshot'
          ? await db.t.query(groupApi.snapshot, args)
          : await db.t.mutation(groupApi[method as keyof typeof groupApi], args);
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      return Response.json({ status: 'error', errorMessage: error.message, errorData: error.data });
    }
    if (method !== 'snapshot') {
      mutationSeen = true;
      await hold?.();
      if (fault === 'mutation response' && matches) {
        fault = undefined;
        throw new TypeError('Injected lost mutation response');
      }
    }
    return Response.json({ status: 'success', value });
  }) as typeof fetch);
  const make = () =>
    new SharedQueueSync(() => {}, {
      request: backend.request,
      close: backend.close,
      subscribe: () => () => {},
      readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
      writeState: async (key, value) => {
        if (key === 'convexSession') await holdSave?.();
        if (key === 'convexSession' && ++sessionSaves === failSaveAt) {
          failSaveAt = undefined;
          throw new Error('Injected local session save failure');
        }
        state.set(key, structuredClone(value));
      },
    });
  const shared = make();
  await shared.hydrate();
  return {
    ...db,
    host,
    friend,
    state,
    shared,
    requests,
    close: backend.close,
    arm: (next: LifecycleFault, action?: string) => {
      fault = next;
      faultAction = action;
      mutationSeen = false;
    },
    failSave: (ordinal: number) => {
      sessionSaves = 0;
      failSaveAt = ordinal;
    },
    holdMutations: (callback: (() => Promise<void>) | undefined) => {
      hold = callback;
    },
    holdSaves: (callback: (() => Promise<void>) | undefined) => {
      holdSave = callback;
    },
    reload: async () => {
      const restored = make();
      await restored.hydrate();
      return restored;
    },
    snapshot: () => db.queue.get(host.token, host),
  };
}
