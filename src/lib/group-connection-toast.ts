/** One group-scoped connection notice; retries never insert rows into a screen. */
export type ConnectionNotice = {
  scope: string;
  status: string;
  /**
   * Whether this activation reached the group service: `connecting` until the
   * first snapshot or successful sync, `disconnected` only after that.
   */
  connection?: string;
  /** The device's own network signal; `false` is the only proof of being offline. */
  online?: boolean;
  error: string;
  pending: number;
  retry: () => Promise<void>;
};
type ToastPort = {
  show: (
    message: string,
    options: { id: string; duration: number; action?: { label: string; onClick: () => void } },
  ) => void;
  dismiss: (id: string) => void;
};

/** Why a shared group is not in sync, as far as this device can tell. */
export type ConnectionProblem =
  /** Opening, joining or restoring the account session; not a failure yet. */
  | 'connecting'
  /** The device reports no network, or requests fail before reaching it. */
  | 'offline'
  /** The network works but Gaute's group service does not answer. */
  | 'unreachable'
  /**
   * The network works but the account session behind group sync could not be
   * restored. Its cause can be the account service or the session itself.
   */
  | 'session';

export const OFFLINE_MESSAGE = 'Offline';
export const UNREACHABLE_MESSAGE = 'Gaute is not responding · saved changes will retry';
export const SESSION_MESSAGE =
  'Could not connect to your Gaute account · saved changes remain on this device';

const NETWORK_ERROR = /^(Failed to fetch|Network request failed|Load failed|NetworkError)/i;
const SERVICE_ERROR = /^Connection unavailable([. ·:]|$)/i;
const SESSION_ERROR =
  /^(Unauthenticated|Session unavailable|Guest session unavailable|Social connection unavailable|Your existing session could not be verified)([. ·:]|$)/i;
const CONNECTING_ERROR = /^Connecting to Gaute([. ·:]|$)/i;

/**
 * Classify a shared group's state. Errors outside the transport and session
 * families are actionable instructions and are returned unchanged.
 *
 * The store reports `offline` for every unsynced state, including a saved
 * group that has not connected yet. Only the device's own signal or a failed
 * request proves the network is gone; a session or service failure while the
 * device is online is reported as what it is.
 */
export function connectionProblem({
  status,
  connection,
  error,
  online,
}: Pick<ConnectionNotice, 'status' | 'connection' | 'error' | 'online'>):
  | ConnectionProblem
  | { message: string }
  | undefined {
  // A successful sync clears its error; never present a stale one beside it.
  if (status === 'synced' || status === 'personal') return undefined;
  const transport =
    !error ||
    NETWORK_ERROR.test(error) ||
    SERVICE_ERROR.test(error) ||
    SESSION_ERROR.test(error) ||
    CONNECTING_ERROR.test(error);
  if (!transport) return { message: error };
  if (status !== 'offline' && !error) return undefined;
  if (online === false) return 'offline';
  if (SESSION_ERROR.test(error)) return 'session';
  if (CONNECTING_ERROR.test(error)) return 'connecting';
  if (!error)
    // A first socket that is still opening is not a failure. Convex reopens a
    // lost socket by itself; while the device is online that is the service.
    return connection === 'disconnected' ? (online ? 'unreachable' : 'offline') : 'connecting';
  // Network and unstructured transport failures: without a device signal they
  // are the closest this platform gets to knowing the network is gone.
  return online ? 'unreachable' : 'offline';
}

/**
 * Why reconnecting the account session failed, as an error the notice can
 * classify: a request that never reached Gaute is a network or service
 * problem (Offline or Gaute is not responding, by the device's signal); lost
 * or unreadable credentials are an account session problem.
 */
export function reconnectError(state: { status: string; reason?: string }): Error | undefined {
  if (state.status === 'active') return undefined;
  return state.status === 'unavailable' && state.reason === 'connection'
    ? Error('Connection unavailable. Your saved plans remain on this device.')
    : Error('Session unavailable. Your saved plans remain on this device.');
}

export const CONNECTING_MESSAGE = 'Still connecting to Gaute · saved changes will retry';
const PROBLEM_MESSAGES: Record<ConnectionProblem, string> = {
  connecting: CONNECTING_MESSAGE,
  offline: OFFLINE_MESSAGE,
  unreachable: UNREACHABLE_MESSAGE,
  session: SESSION_MESSAGE,
};
const TRANSIENT = new Set(Object.values(PROBLEM_MESSAGES));

export type ConnectionToastTiming = {
  /**
   * How long a transport or session problem must last before it is shown. A
   * reconnecting socket or a session restored a moment later clears it first.
   * Actionable instructions and the result of a manual retry show at once.
   */
  graceMs?: number;
  /** How long a first connection may take before saying it is still trying. */
  connectingPatienceMs?: number;
};
export function createGroupConnectionToast(
  port: ToastPort,
  t: (text: string) => string,
  { graceMs = 4000, connectingPatienceMs = 20000 }: ConnectionToastTiming = {},
) {
  const id = 'group-connection';
  let current: ConnectionNotice | undefined;
  let retryError = '';
  let signature = '';
  // The message on screen; reset when the group changes so it gets its own wait.
  let shown = '';
  let displayed = false;
  let request = 0;
  let busy = false;
  // The problem kind being waited out, and the kinds whose wait is over
  // ('*' after a manual retry). Both reset once the group is fine again.
  let waiting = '';
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let waited = '';
  function resetWait() {
    clearTimeout(waitTimer);
    waitTimer = undefined;
    waiting = '';
    waited = '';
  }
  function message() {
    if (!current?.scope) return '';
    if (busy) return 'Reconnecting…';
    const problem = connectionProblem({ ...current, error: retryError || current.error });
    if (!problem) return '';
    return typeof problem === 'object' ? problem.message : PROBLEM_MESSAGES[problem];
  }
  function publish() {
    const next = message();
    const kind = next === CONNECTING_MESSAGE ? 'connecting' : TRANSIENT.has(next) ? 'problem' : '';
    const delay = kind === 'connecting' ? connectingPatienceMs : graceMs;
    if (!kind) {
      if (!busy) resetWait();
    } else if (delay && !TRANSIENT.has(shown) && waited !== '*' && waited !== kind) {
      // Once shown, a problem may change its wording without another wait.
      if (waiting !== kind) {
        clearTimeout(waitTimer);
        waiting = kind;
        waitTimer = setTimeout(() => {
          waitTimer = undefined;
          waiting = '';
          waited = kind;
          publish();
        }, delay);
      }
      // Nothing transient is shown yet; withdraw an earlier instruction.
      if (displayed) {
        displayed = false;
        signature = '';
        shown = '';
        port.dismiss(id);
      }
      return;
    }
    const value = JSON.stringify([current?.scope, next, busy]);
    if (signature === value) return;
    signature = value;
    shown = next;
    displayed = !!next;
    if (!next) return port.dismiss(id);
    port.show(t(next), {
      id,
      duration: Infinity,
      action: busy ? undefined : { label: t('Retry'), onClick: () => void retry() },
    });
  }
  async function retry() {
    if (!current?.scope || busy) return;
    const snapshot = current;
    const attempt = ++request;
    busy = true;
    retryError = '';
    publish();
    try {
      await snapshot.retry();
    } catch (error) {
      if (attempt === request && current?.scope === snapshot.scope)
        retryError = error instanceof Error ? error.message : 'Could not connect. Try again.';
    } finally {
      if (attempt === request) {
        busy = false;
        // The person asked; answer now instead of waiting out the grace again.
        waited = '*';
        publish();
      }
    }
  }
  return {
    update(next: ConnectionNotice) {
      if (current?.scope !== next.scope) {
        ++request;
        busy = false;
        retryError = '';
        shown = '';
        resetWait();
      } else if (
        retryError &&
        (next.status !== current.status ||
          next.error !== current.error ||
          next.connection !== current.connection)
      )
        // Newer store state replaces what the last manual retry reported.
        retryError = '';
      current = next;
      publish();
    },
    dispose() {
      ++request;
      current = undefined;
      retryError = '';
      signature = '';
      shown = '';
      displayed = false;
      busy = false;
      resetWait();
      port.dismiss(id);
    },
  };
}
