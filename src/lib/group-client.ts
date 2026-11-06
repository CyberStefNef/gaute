import { ConvexError } from 'convex/values';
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
/** Convert a structured group queue failure; other errors pass through unchanged. */
export function groupRequestError(error: unknown): unknown {
  if (
    !(error instanceof ConvexError) ||
    !error.data ||
    typeof error.data !== 'object' ||
    !('message' in error.data)
  )
    return error;
  const data = error.data as { message: unknown; status?: unknown; rejectedOperationIds?: unknown };
  const status = typeof data.status === 'number' ? data.status : undefined;
  return new GroupRequestError(
    String(data.message),
    status !== undefined && (status === 429 || status >= 500),
    status,
    Array.isArray(data.rejectedOperationIds)
      ? data.rejectedOperationIds.filter((id: unknown): id is string => typeof id === 'string')
      : [],
  );
}
export type GroupSocialAdapter = {
  request: (
    method: GroupMethod,
    credentials: Credentials | undefined,
    input: unknown,
    options: { review?: boolean } | undefined,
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
const connecting = () =>
  new GroupRequestError('Connecting to Gaute · saved changes will retry', true);
// Groups use the authenticated identity runtime only. Until it is connected,
// requests fail retryably and subscriptions report a disconnected state.
export const groupBackend: GroupBackend = {
  request(method, credentials, input, options) {
    if (!socialAdapter) return Promise.reject(connecting());
    return socialAdapter.request(method, credentials, input, options);
  },
  subscribe(credentials, changed, connection, error) {
    let stop: (() => void) | undefined;
    const start = () => {
      stop?.();
      stop = undefined;
      if (socialAdapter) stop = socialAdapter.subscribe(credentials, changed, connection, error);
      else connection(false);
    };
    adapterListeners.add(start);
    start();
    return () => {
      adapterListeners.delete(start);
      stop?.();
    };
  },
  close: () => {},
};

/**
 * Public form of an authenticated backend failure. Private-sync conflicts stay
 * structured, server messages stay readable, queue failures keep their status,
 * and transport failures (network, timeouts, lost concurrency races) stay
 * retryable so the offline queue resumes on its own after an outage.
 */
export function socialRequestError(error: unknown): Error {
  if (
    error instanceof ConvexError &&
    typeof error.data === 'object' &&
    error.data !== null &&
    'code' in error.data &&
    error.data.code === 'PRIVATE_SYNC_CONFLICT'
  )
    return error;
  if (error instanceof ConvexError && typeof error.data === 'string') return new Error(error.data);
  const group = groupRequestError(error);
  if (group instanceof GroupRequestError) return group;
  return new GroupRequestError(
    'Connection unavailable. Your saved plans remain on this device.',
    true,
  );
}
