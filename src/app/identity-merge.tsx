import { useShallow } from 'zustand/react/shallow';
import { uniqueId } from '@/lib/unique-id';
import { BACKEND_URL } from '@/lib/backend-url';
import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { makeFunctionReference } from 'convex/server';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { useSocial } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { usePrivateSync } from '@/components/private-sync-bridge';
import { useIdentityRestoration } from '@/lib/use-identity-restoration';
import { readIdentityArchive } from '@/lib/identity-local-state';
import { readState, writeState } from '@/lib/storage';
import type { VisitOperation } from '@/lib/social-visit-journal';
import { useAppNavigation } from '@/lib/use-app-navigation';
const origin = BACKEND_URL;
const scope = new URL(origin).origin,
  key = `identityMergeClient:${scope}`;
type SavedMerge = {
  operationId: string;
  sourceId: string;
  targetId: string;
  previewHash: string;
  targetName: string;
};
export default function IdentityMerge() {
  const navigation = useAppNavigation();
  const { source } = useLocalSearchParams<{ source?: string }>();
  const social = useSocial(),
    { identityRuntime } = social,
    store = useStore(
      useShallow((state) => ({
        archiveIdentity: state.archiveIdentity,
        groupVaultProofs: state.groupVaultProofs,
        pendingChanges: state.pendingChanges,
        ready: state.ready,
      })),
    ),
    { t } = useTranslation(),
    restore = useIdentityRestoration(),
    { client: sync } = usePrivateSync();
  const [saved, setSaved] = useState<SavedMerge | null>(null),
    [preview, setPreview] = useState<any>(null),
    [status, setStatus] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    void readState<SavedMerge>(key)
      .then((value) => {
        if (alive && value) setSaved(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!saved) return;
    let alive = true;
    const poll = () =>
      void identityRuntime()
        .identityMergeStatus(saved.operationId)
        .then((value) => {
          if (alive) setStatus(value);
        })
        .catch(() => {});
    poll();
    const timer = setInterval(poll, 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [saved, identityRuntime]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (value) {
      setError(
        value instanceof Error
          ? value.message
          : 'Merge unavailable. Both identities are preserved.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function prepareReview() {
    if (!source || !social.backend || social.state?.status !== 'active')
      throw Error('Open this review from the authorized profiles list.');
    const backend = social.backend;
    await backend.flushPrivacy();
    if (
      store.pendingChanges ||
      backend.getVisitJournal()?.getSnapshot().pending.length ||
      backend.getPrivacy()?.getSnapshot().pending.length
    )
      throw Error('Sync or review pending group, history and privacy changes before merging.');
    await store.archiveIdentity(origin, social.state.personId);
    await backend.ensureGroups();
    await backend.mutation(makeFunctionReference<'mutation'>('identity:saveGroups'), {
      proofs: await store.groupVaultProofs(),
    });
    await sync?.enable();
    if (!sync || sync.getSnapshot().conflict || sync.getSnapshot().error)
      throw Error('Resolve private synchronization before reviewing the merge.');
    const value = await backend.query(makeFunctionReference<'query'>('identityMerge:preview'), {
      sourceId: source,
    });
    const archive = await readIdentityArchive(origin, source, { readState, writeState });
    const journal = await readState<{ pending: VisitOperation[] }>(
        `socialIdentity:${scope}:visits:${source}`,
      ),
      privacy = await readState<unknown[]>(`socialIdentity:${scope}:privacy:${source}`);
    if (archive.session?.outbox.length || journal?.pending.length || privacy?.length)
      throw Error(
        'Switch to the other profile and sync or review its pending changes before merging. Its saved work is preserved.',
      );
    if (
      archive.exists &&
      JSON.stringify(archive.plan) !== JSON.stringify(value.sourceCloud.data?.plan ?? [])
    )
      throw Error(
        'The other profile has an unsynchronized local draft. Switch to it and resolve private synchronization before merging.',
      );
    setPreview(value);
  }
  return (
    <Screen>
      <ScreenHeader title={t('Merge your profiles')} />
      <ScreenScroll>
        <Card className="gap-3 p-4">
          <Text>
            {t('Permanently combine these profiles. You can switch between them instead.')}
          </Text>
          {!source && !saved && (
            <Button
              variant="outline"
              onPress={() => navigation.open('/identity-settings', 'replace')}
            >
              <Text>{t('Your profiles')}</Text>
            </Button>
          )}
          {!saved && source && (
            <>
              {!preview && (
                <Button
                  disabled={busy || !social.backend || !store.ready}
                  onPress={() => void run(prepareReview)}
                >
                  <Text>{t('Prepare merge review')}</Text>
                </Button>
              )}
              {preview && (
                <>
                  <Text className="text-lg font-semibold">
                    {preview.source.name || t('Unnamed profile')} →{' '}
                    {preview.target.name || t('Unnamed profile')}
                  </Text>
                  <Text>
                    {t('%{count} friendship contacts to review', { count: preview.friends })}
                  </Text>
                  <Text>
                    {t('%{count} group memberships retained', { count: preview.memberships })}
                  </Text>
                  <Text>
                    {t('%{count} combined private plan stops', { count: preview.privateStops })}
                  </Text>
                  <Text>
                    {t('%{count} visits to move', { count: preview.visits })}
                    {preview.moreVisits ? '+' : ''}
                  </Text>
                  <Text accessibilityRole="alert">
                    {t(
                      'Your name and preferences stay selected. Past attendance becomes private; blocks and Ghost mode stay protected. The other profile is signed out, its invitations expire and its event responses need confirmation. Group records and calendars are kept.',
                    )}
                  </Text>
                  <Button
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        const next: SavedMerge = {
                          operationId: uniqueId('merge_'),
                          sourceId: preview.source.id,
                          targetId: preview.target.id,
                          previewHash: preview.hash,
                          targetName: preview.target.name,
                        };
                        await store.archiveIdentity(origin, next.targetId);
                        await writeState(key, next);
                        if (JSON.stringify(await readState(key)) !== JSON.stringify(next))
                          throw Error('Merge progress could not be saved. Nothing was combined.');
                        setSaved(next);
                        const runtime = identityRuntime();
                        await runtime.prepareIdentityTransition('merge');
                        await social.refreshTransition();
                        await runtime.beginIdentityMerge(next);
                      })
                    }
                  >
                    <Text>{t('Confirm permanent merge')}</Text>
                  </Button>
                </>
              )}
            </>
          )}
          {saved && (
            <>
              <Text accessibilityLiveRegion="polite">
                {status
                  ? status.state === 'complete'
                    ? t('Merge complete')
                    : status.state === 'blocked'
                      ? t('Merge paused')
                      : t('Merging… %{percent}%', {
                          percent: Math.min(100, Math.round((status.phase / status.total) * 100)),
                        })
                  : t('Checking saved progress…')}
              </Text>
              {!status && (
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      const runtime = identityRuntime();
                      await runtime.prepareIdentityTransition('merge');
                      await social.refreshTransition();
                      await runtime.beginIdentityMerge(saved);
                    })
                  }
                >
                  <Text>{t('Retry saved merge request')}</Text>
                </Button>
              )}
              {status?.state === 'blocked' && (
                <>
                  <Text>
                    {t('Merge paused. Your progress is saved. Try again or contact support.')}
                  </Text>
                  <Button
                    disabled={busy}
                    onPress={() =>
                      void run(() => identityRuntime().retryIdentityMerge(saved.operationId))
                    }
                  >
                    <Text>{t('Retry paused merge')}</Text>
                  </Button>
                </>
              )}
              {status?.state === 'complete' && (
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      await restore(saved.targetId, saved.targetName);
                      await writeState(key, null);
                      setSaved(null);
                      navigation.open('/identity-settings', 'replace');
                    })
                  }
                >
                  <Text>{t('Use merged profile')}</Text>
                </Button>
              )}
              {!status && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      const runtime = identityRuntime(),
                        actual = await runtime.identityMergeStatus(saved.operationId);
                      if (actual)
                        throw Error('The server accepted this merge. Finish its saved progress.');
                      await runtime.cancelIdentityTransition();
                      await social.refreshTransition();
                      await writeState(key, null);
                      setSaved(null);
                      setPreview(null);
                      await social.connect();
                    })
                  }
                >
                  <Text>{t('Cancel an unstarted merge')}</Text>
                </Button>
              )}
            </>
          )}
          {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
        </Card>
      </ScreenScroll>
    </Screen>
  );
}
