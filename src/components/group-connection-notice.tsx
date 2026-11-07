import { useShallow } from 'zustand/react/shallow';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { useStore } from '@/lib/store';
import { useSocial } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { createGroupConnectionToast, reconnectError } from '@/lib/group-connection-toast';
import { toast } from './ui/sonner';

export function GroupConnectionNotice() {
  const store = useStore(
    useShallow((state) => ({
      currentMemberId: state.currentMemberId,
      groupUnavailable: state.groupUnavailable,
      notificationGroupId: state.notificationGroupId,
      pendingChanges: state.pendingChanges,
      shared: state.shared,
      sharedError: state.sharedError,
      sharedStatus: state.sharedStatus,
      sharedConnection: state.sharedConnection,
      syncShared: state.syncShared,
    })),
  );
  const { reconnect } = useSocial();
  // QueryProvider wires this to expo-network on native and browser events on web.
  const online = useSyncExternalStore(subscribeOnline, deviceOnline);
  const { t } = useTranslation();
  const notice = useMemo(
    () =>
      createGroupConnectionToast(
        {
          show: (message, options) => {
            toast(message, options);
          },
          dismiss: (id) => {
            toast.dismiss(id);
          },
        },
        t,
      ),
    [t],
  );
  useEffect(() => {
    notice.update({
      // Retrying cannot reach a group this device lost; Tonight explains it and
      // offers the way back instead of a notice on every screen.
      scope:
        store.shared && !store.groupUnavailable
          ? `${store.notificationGroupId ?? ''}:${store.currentMemberId ?? 'viewer'}`
          : '',
      status: store.sharedStatus,
      connection: store.sharedConnection,
      online,
      error: store.sharedError,
      pending: store.pendingChanges,
      retry: async () => {
        // Report what actually failed: the network or service, or the session.
        const failure = reconnectError(await reconnect());
        if (failure) throw failure;
        await store.syncShared();
      },
    });
  });
  useEffect(() => () => notice.dispose(), [notice]);
  return null;
}

// Stable across renders, so the store subscription is made once.
function subscribeOnline(listener: () => void) {
  return onlineManager.subscribe(() => listener());
}

function deviceOnline() {
  return (
    onlineManager.isOnline() &&
    !(typeof navigator !== 'undefined' && 'onLine' in navigator && navigator.onLine === false)
  );
}
