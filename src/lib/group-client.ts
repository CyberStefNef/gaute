import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import { ConvexError } from 'convex/values';
import { api } from '../../convex/_generated/api';
import type { QueueSnapshot } from './shared-protocol';

export type GroupMethod =
  | 'create'
  | 'prepareCreate'
  | 'snapshot'
  | 'apply'
  | 'member'
  | 'prepareJoin'
  | 'viewShare'
  | 'presence'
  | 'comeHere'
  | 'notifications'
  | 'paymentRounds'
  | 'ratings'
  | 'routes'
  | 'safety'
  | 'deleteMembership';
export type Credentials = { token: string; memberToken?: string; adminToken?: string };
export type GroupBackend = {
  request: (method: GroupMethod, credentials?: Credentials, input?: unknown) => Promise<any>;
  subscribe: (
    credentials: Credentials,
    changed: (snapshot: QueueSnapshot) => void,
    connection: (connected: boolean) => void,
    error: (error: Error) => void,
  ) => () => void;
  close: () => void;
};
const url = process.env.EXPO_PUBLIC_CONVEX_URL || 'https://gaute.beer';
export class GroupRequestError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
    readonly rejectedOperationIds: string[] = [],
  ) {
    super(message);
  }
}
function publicError(error: unknown): Error {
  if (
    error instanceof ConvexError &&
    error.data &&
    typeof error.data === 'object' &&
    'message' in error.data
  )
    return new GroupRequestError(
      String(error.data.message),
      'status' in error.data &&
        typeof error.data.status === 'number' &&
        (error.data.status === 429 || error.data.status >= 500),
      'status' in error.data && typeof error.data.status === 'number'
        ? error.data.status
        : undefined,
      'rejectedOperationIds' in error.data && Array.isArray(error.data.rejectedOperationIds)
        ? error.data.rejectedOperationIds.filter(
            (id: unknown): id is string => typeof id === 'string',
          )
        : [],
    );
  return new GroupRequestError('Connection unavailable · saved changes will retry', true);
}
export function createGroupBackend(
  address = url,
  networkFetch: typeof fetch = fetch,
): GroupBackend {
  let client: ConvexClient | undefined;
  const pending = new Set<AbortController>();
  const getClient = () => (client ||= new ConvexClient(address, { unsavedChangesWarning: false }));
  return {
    async request(method, credentials, input) {
      // Keep online-only actions bounded and cancellable. Durable offline
      // operations are retried by SharedQueueSync; subscriptions use WebSockets.
      const controller = new AbortController();
      pending.add(controller);
      const current = new ConvexHttpClient(address, {
        fetch: (url, init) =>
          networkFetch(url, {
            ...init,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
          }),
      });
      const args = JSON.parse(JSON.stringify(credentials || {}));
      try {
        const task =
          method === 'snapshot'
            ? current.query(api.groups.snapshot, args)
            : method === 'create'
              ? current.mutation(api.groups.create, {
                  name: (input as { name: string }).name,
                  ...((input as { preparation?: Credentials }).preparation
                    ? { preparation: (input as { preparation: Required<Credentials> }).preparation }
                    : {}),
                })
              : method === 'prepareCreate'
                ? current.mutation(api.groups.prepareCreate, {})
                : method === 'comeHere'
                  ? current.mutation(api.groups.comeHere, {
                      ...args,
                      ...(input === undefined ? {} : { input }),
                    })
                  : method === 'viewShare' ||
                      method === 'deleteMembership' ||
                      method === 'prepareJoin'
                    ? current.mutation(api.groups[method], args)
                    : current.mutation(api.groups[method], {
                        ...args,
                        input: JSON.parse(JSON.stringify(input)),
                      });
        const result = await task;
        if (
          method === 'deleteMembership' ||
          method === 'prepareJoin' ||
          method === 'prepareCreate' ||
          (method === 'safety' && (input as { action?: string })?.action === 'report')
        )
          return result;
        if (!['snapshot', 'create', 'member', 'viewShare'].includes(method))
          return await current.query(api.groups.snapshot, args);
        return result;
      } catch (error) {
        throw publicError(error);
      } finally {
        pending.delete(controller);
      }
    },
    subscribe(credentials, changed, connection, error) {
      const current = getClient();
      const unsubscribe = current.onUpdate(api.groups.snapshot, credentials, changed, (e) =>
        error(publicError(e)),
      );
      const state = current.subscribeToConnectionState((s) => connection(s.isWebSocketConnected));
      return () => {
        unsubscribe();
        state();
      };
    },
    close() {
      for (const controller of pending) controller.abort();
      pending.clear();
      const closing = client;
      client = undefined;
      void closing?.close();
    },
  };
}
export const groupBackend = createGroupBackend();
