import { useShallow } from 'zustand/react/shallow';
import { useEffect, useMemo } from 'react';
import { useStore } from '@/lib/store';
import { useSocial } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { createGroupConnectionToast } from '@/lib/group-connection-toast';
import { toast } from './ui/sonner';

export function GroupConnectionNotice() {
  const store = useStore(
    useShallow((state) => ({
      currentMemberId: state.currentMemberId,
      notificationGroupId: state.notificationGroupId,
      pendingChanges: state.pendingChanges,
      shared: state.shared,
      sharedError: state.sharedError,
      sharedStatus: state.sharedStatus,
      syncShared: state.syncShared,
    })),
  );
  const { connect } = useSocial();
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
      scope: store.shared
        ? `${store.notificationGroupId ?? ''}:${store.currentMemberId ?? 'viewer'}`
        : '',
      status: store.sharedStatus,
      error: store.sharedError,
      pending: store.pendingChanges,
      retry: async () => {
        if (!(await connect()))
          throw Error('Connection unavailable. Your saved plans remain on this device.');
        await store.syncShared();
      },
    });
  });
  useEffect(() => () => notice.dispose(), [notice]);
  return null;
}
