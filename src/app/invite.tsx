import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useRef, useState } from 'react';
import { InviteDialog } from '@/components/invite-dialog';
import { RisingSheet } from '@/components/rising-sheet';
import { useStore } from '@/lib/store';
import { useLocalUsage } from '@/lib/local-usage';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';

export default function InviteScreen() {
  const store = useStore(
      useShallow((state) => ({
        shared: state.shared,
        shareUrl: state.shareUrl,
        createShared: state.createShared,
        createViewLink: state.createViewLink,
        readonly: state.readonly,
        ready: state.ready,
      })),
    ),
    usage = useLocalUsage(),
    { t } = useTranslation(),
    { back } = useAppNavigation();
  const [invite, setInvite] = useState<{ url: string; view: boolean }>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const started = useRef(false),
    request = useRef(0);
  const latest = useRef(store);
  useEffect(() => {
    latest.current = store;
  }, [store]);
  const prepare = useCallback(
    async (view: boolean) => {
      const id = ++request.current;
      setBusy(true);
      setError('');
      try {
        usage.record('share_started');
        const s = latest.current;
        if (s.shared && !s.shareUrl) throw Error('Open a new invite to reconnect to this group.');
        const editUrl = s.shared ? s.shareUrl : await s.createShared();
        const url = view && !s.readonly ? await s.createViewLink() : editUrl;
        if (request.current === id) setInvite({ url, view });
      } catch (e) {
        if (request.current === id)
          setError(e instanceof Error ? e.message : 'Could not create an invite. Try again.');
      } finally {
        if (request.current === id) setBusy(false);
      }
    },
    [usage],
  );
  useEffect(() => {
    if (!store.ready || started.current) return;
    started.current = true;
    void prepare(store.readonly);
  }, [store.ready, store.readonly, prepare]);
  return (
    <RisingSheet layer="invite">
      <InviteDialog
        invite={invite}
        readonly={store.readonly}
        busy={busy}
        error={t(error)}
        onChoose={(view) => void prepare(view)}
        onClose={() => {
          request.current++;
          back('/tonight');
        }}
      />
    </RisingSheet>
  );
}
