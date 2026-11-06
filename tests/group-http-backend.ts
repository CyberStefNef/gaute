import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { ConvexError } from 'convex/values';
import {
  GroupRequestError,
  type Credentials,
  type GroupBackend,
  type GroupMethod,
} from '../src/lib/group-client';
import { groupApi } from './group-harness';

// Test-only HTTP transport over the capability harness. Tests intercept its
// requests to simulate lost responses, retries and network failures.
export function publicError(error: unknown): Error {
  if (error instanceof ConvexError && typeof error.data === 'string') return new Error(error.data);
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
/** These mutations answer for themselves; every other change is followed by a snapshot. */
const RETURNS_RESULT = new Set<GroupMethod>([
  'create',
  'member',
  'viewShare',
  'deleteMembership',
  'prepareJoin',
  'prepareCreate',
]);
function mutationArgs(method: GroupMethod, args: Record<string, unknown>, input: unknown) {
  if (method === 'prepareCreate') return {};
  if (method === 'create') {
    const { name, preparation } = input as { name: string; preparation?: Credentials };
    return { name, ...(preparation ? { preparation } : {}) };
  }
  if (method === 'viewShare' || method === 'deleteMembership' || method === 'prepareJoin')
    return args;
  if (method === 'comeHere' && input === undefined) return args;
  return { ...args, input: JSON.parse(JSON.stringify(input)) };
}
export function createGroupBackend(
  address: string,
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
        if (method === 'snapshot') return await current.query(groupApi.snapshot, args);
        const reference = groupApi[
          method as keyof typeof groupApi
        ] as FunctionReference<'mutation'>;
        const result = await current.mutation(reference, mutationArgs(method, args, input));
        const report = method === 'safety' && (input as { action?: string })?.action === 'report';
        return RETURNS_RESULT.has(method) || report
          ? result
          : await current.query(groupApi.snapshot, args);
      } catch (error) {
        throw publicError(error);
      } finally {
        pending.delete(controller);
      }
    },
    subscribe(credentials, changed, connection, error) {
      const current = getClient();
      const unsubscribe = current.onUpdate(groupApi.snapshot, credentials, changed, (e) =>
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
