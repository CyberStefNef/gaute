import { ConvexClient } from 'convex/browser';
import { ConvexError } from 'convex/values';
import { api } from '../../convex/_generated/api';
import type { QueueSnapshot } from './shared-protocol';

export type GroupMethod =
  | 'create'
  | 'snapshot'
  | 'apply'
  | 'member'
  | 'viewShare'
  | 'presence'
  | 'comeHere'
  | 'notifications'
  | 'paymentRounds'
  | 'ratings'
  | 'routes';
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
function publicError(error: unknown): Error {
  if (
    error instanceof ConvexError &&
    error.data &&
    typeof error.data === 'object' &&
    'message' in error.data
  )
    return new Error(String(error.data.message));
  return new Error('Connection unavailable · saved changes will retry');
}
export function createGroupBackend(address = url): GroupBackend {
  let client: ConvexClient | undefined;
  const pending = new Set<(reason: Error) => void>();
  const getClient = () => (client ||= new ConvexClient(address, { unsavedChangesWarning: false }));
  return {
    async request(method, credentials, input) {
      const current = getClient();
      const args = JSON.parse(JSON.stringify(credentials || {}));
      let cancel!: (error: Error) => void;
      const interrupted = new Promise<never>((_, reject) => {
        cancel = reject;
        pending.add(reject);
      });
      try {
        const task =
          method === 'snapshot'
            ? current.query(api.groups.snapshot, args)
            : method === 'create'
              ? current.mutation(api.groups.create, { name: (input as { name: string }).name })
              : method === 'viewShare' || method === 'comeHere'
                ? current.mutation(api.groups[method], args)
                : current.mutation(api.groups[method], {
                    ...args,
                    input: JSON.parse(JSON.stringify(input)),
                  });
        return await Promise.race([task, interrupted]);
      } catch (error) {
        throw publicError(error);
      } finally {
        pending.delete(cancel);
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
      for (const reject of pending) reject(new Error('Connection paused'));
      pending.clear();
      const closing = client;
      client = undefined;
      void closing?.close();
    },
  };
}
export const groupBackend = createGroupBackend();
