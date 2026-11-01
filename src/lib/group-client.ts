import { BACKEND_URL } from './backend-url';
import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { ConvexError } from 'convex/values';
import { api } from '../../convex/_generated/api';
import type { QueueSnapshot } from './shared-protocol';

export type GroupMethod =
  | 'lifecycle'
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
export type Credentials = {
  token: string;
  memberToken?: string;
  adminToken?: string;
  eveningRevision?: number;
  participationRevision?: number;
};
export type GroupBackend = {
  request: (
    method: GroupMethod,
    credentials?: Credentials,
    input?: unknown,
    options?: { review?: boolean },
  ) => Promise<any>;
  subscribe: (
    credentials: Credentials,
    changed: (snapshot: QueueSnapshot) => void,
    connection: (connected: boolean) => void,
    error: (error: Error) => void,
  ) => () => void;
  close: () => void;
};
const url = BACKEND_URL;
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
        if (method === 'snapshot') return await current.query(api.groups.snapshot, args);
        const reference = api.groups[method] as FunctionReference<'mutation'>;
        const result = await current.mutation(reference, mutationArgs(method, args, input));
        const report = method === 'safety' && (input as { action?: string })?.action === 'report';
        return RETURNS_RESULT.has(method) || report
          ? result
          : await current.query(api.groups.snapshot, args);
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
export type GroupSocialAdapter = {
  request: (
    method: GroupMethod,
    credentials: Credentials | undefined,
    input: unknown,
    options: { review?: boolean } | undefined,
    legacy: GroupBackend,
  ) => Promise<any>;
  subscribe: GroupBackend['subscribe'];
  privacyRevision: () => number | undefined;
  sharePaymentDetails: (credentials: Credentials) => Promise<void>;
};
let socialAdapter: GroupSocialAdapter | undefined;
const adapterListeners = new Set<() => void>();
export function configureGroupSocial(adapter?: GroupSocialAdapter) {
  socialAdapter = adapter;
  for (const changed of adapterListeners) changed();
}
export async function shareGroupPaymentDetails(credentials: Credentials) {
  if (!socialAdapter) throw Error('Connect your Gaute identity before sharing.');
  await socialAdapter.sharePaymentDetails(credentials);
}
export function groupOperationPrivacy() {
  return { occurredAt: Date.now(), privacyRevision: socialAdapter?.privacyRevision() };
}
const legacyBackend = createGroupBackend();
export const groupBackend: GroupBackend = {
  request(method, credentials, input, options) {
    if (socialAdapter)
      return socialAdapter.request(method, credentials, input, options, legacyBackend);
    if (process.env.EXPO_PUBLIC_SOCIAL_ENABLED === '1' && method !== 'snapshot')
      return Promise.reject(new Error('Connect your Gaute identity before changing a group.'));
    return legacyBackend.request(method, credentials, input, options);
  },
  subscribe(credentials, changed, connection, error) {
    let stop: (() => void) | undefined;
    const start = () => {
      stop?.();
      stop = (socialAdapter ?? legacyBackend).subscribe(credentials, changed, connection, error);
    };
    adapterListeners.add(start);
    start();
    return () => {
      adapterListeners.delete(start);
      stop?.();
    };
  },
  close: () => legacyBackend.close(),
};
