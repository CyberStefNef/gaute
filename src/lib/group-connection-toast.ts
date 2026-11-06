/** One group-scoped connection notice; retries never insert rows into a screen. */
export type ConnectionNotice = {
  scope: string;
  status: string;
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
// Connecting takes a moment after opening or joining; that is not being offline.
const OFFLINE_GRACE_MS = 4000;
export function createGroupConnectionToast(
  port: ToastPort,
  t: (text: string) => string,
  offlineGraceMs = OFFLINE_GRACE_MS,
) {
  const id = 'group-connection';
  let current: ConnectionNotice | undefined;
  let signature = '';
  let request = 0;
  let busy = false;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let graceOver = false;
  function publish() {
    const transportError =
      /^(Unauthenticated|Session unavailable|Connection unavailable|Failed to fetch|Network request failed)([. ·:]|$)/i.test(
        current?.error ?? '',
      );
    const message = current?.scope
      ? busy
        ? 'Reconnecting…'
        : current.error && !transportError
          ? current.error
          : current.status === 'offline' || transportError
            ? 'Offline'
            : ''
      : '';
    if (message !== 'Offline') {
      clearTimeout(graceTimer);
      graceTimer = undefined;
      graceOver = false;
    } else if (offlineGraceMs && !graceOver && !signature.includes('Offline')) {
      graceTimer ??= setTimeout(() => {
        graceTimer = undefined;
        graceOver = true;
        publish();
      }, offlineGraceMs);
      return;
    }
    const next = JSON.stringify([current?.scope, message, busy]);
    if (signature === next) return;
    signature = next;
    if (!message) return port.dismiss(id);
    port.show(t(message), {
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
    publish();
    try {
      await snapshot.retry();
    } catch (error) {
      if (attempt === request && current?.scope === snapshot.scope)
        current = {
          ...current,
          error: error instanceof Error ? error.message : 'Could not connect. Try again.',
        };
    } finally {
      if (attempt === request) {
        busy = false;
        publish();
      }
    }
  }
  return {
    update(next: ConnectionNotice) {
      if (current?.scope !== next.scope) {
        ++request;
        busy = false;
      }
      current = next;
      publish();
    },
    dispose() {
      ++request;
      current = undefined;
      signature = '';
      busy = false;
      clearTimeout(graceTimer);
      graceTimer = undefined;
      graceOver = false;
      port.dismiss(id);
    },
  };
}
