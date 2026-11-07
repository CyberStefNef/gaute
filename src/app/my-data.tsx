import { useShallow } from 'zustand/react/shallow';
import { uniqueId } from '@/lib/unique-id';
import { BACKEND_URL } from '@/lib/backend-url';
import { localIdentityExport } from '@/lib/local-identity-export';
import { useEffect, useState } from 'react';
import { ConvexHttpClient } from 'convex/browser';
import { readState, writeState } from '@/lib/storage';
import { makeFunctionReference } from 'convex/server';
import { useSocial, useSocialQuery, useVisitJournal } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { useProfile } from '@/lib/profile';
import { useTranslation } from '@/lib/language';
import { collectPersonalExport, type ExportSection } from '@/lib/personal-data-export';
import { saveDataExport } from '@/lib/save-data-export';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { GroupDataDeletion } from '@/components/group-data-deletion';
import { MenuListItem } from '@/components/ui/menu-list';
import Download from 'lucide-react-native/icons/download';
import Mail from 'lucide-react-native/icons/mail';
import Trash2 from 'lucide-react-native/icons/trash';
import { Icon } from '@/components/ui/icon';
import { SettingsSection } from '@/components/settings-section';

export default function MyData() {
  const { t } = useTranslation();
  const { savedGroups } = useStore(
    useShallow((state) => ({
      savedGroups: state.savedGroups,
    })),
  );
  const { state } = useSocial();
  return (
    <Screen>
      <ScreenHeader title={t('Your Gaute data')} />
      <ScreenScroll>
        <DeletionProgress />
        <SocialEntry requireName={false}>
          <DataAccess />
          <DataRequests />
        </SocialEntry>
        <SettingsSection title={t('Group data')}>
          {savedGroups.length ? (
            savedGroups.map((group) => (
              <GroupDataDeletion
                key={group.invite}
                invite={group.invite}
                label={group.label}
                compact
              />
            ))
          ) : (
            <Text className="text-sm text-muted-foreground">{t('No saved groups.')}</Text>
          )}
          {state?.status === 'unavailable' || state?.status === 'recovery-required' ? (
            <GroupDataDeletion compact />
          ) : null}
        </SettingsSection>
        <SocialEntry requireName={false}>
          <DataDeletion />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function DataAccess() {
  const { backend, state } = useSocial();
  const { profile } = useProfile();
  const store = useStore(
    useShallow((state) => ({
      favoritePlaces: state.favoritePlaces,
      privatePlan: state.privatePlan,
      ready: state.ready,
    })),
  );
  const journal = useVisitJournal();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  async function exportData() {
    if (!backend || busy) return;
    setBusy(true);
    setError('');
    setMessage('Preparing your export…');
    try {
      // Link possession-proven legacy memberships before reading their own records.
      await backend.ensureGroups();
      const text = await collectPersonalExport(
        (section: ExportSection, cursor) =>
          backend.query(makeFunctionReference<'query'>('personalData:page'), {
            section,
            paginationOpts: { cursor, numItems: 50 },
          }),
        {
          profile: { displayName: profile.displayName },
          privatePlan: await store.privatePlan(),
          favoritePlaces: store.favoritePlaces,
          pendingVisits: journal.pending,
          cachedVisits: journal.entries,
          savedProfiles:
            state?.status === 'active'
              ? await localIdentityExport(
                  BACKEND_URL,
                  state.personId,
                  (await backend.mergedIdentityOrigins()).origins.map((row) => row.id),
                  { readState },
                )
              : [],
        },
        (_, records) => setMessage(t('Preparing export · %{count} records', { count: records })),
      );
      await saveDataExport(
        text,
        `gaute-data-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
      );
      setMessage('Your export was handed to the system. Keep it somewhere private.');
    } catch (value) {
      setMessage('');
      setError(
        value instanceof Error ? value.message : 'Your data could not be exported. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-4 py-3">
      <MenuListItem
        title={t(busy ? 'Preparing your export…' : 'Export my data')}
        icon={<Icon as={Download} size={20} />}
        disabled={busy || !store.ready}
        onPress={() => void exportData()}
      />
      {!!message && <Text accessibilityLiveRegion="polite">{t(message)}</Text>}
      {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
    </View>
  );
}
function DataDeletion() {
  const { requestDeletion } = useSocial();
  const { clearProfile } = useProfile();
  const store = useStore(
    useShallow((state) => ({
      clearDeletedSocialData: state.clearDeletedSocialData,
    })),
  );
  const { t } = useTranslation();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <View className="gap-3 py-3">
      <MenuListItem
        title={t('Delete my Gaute data')}
        icon={<Icon as={Trash2} size={20} className="text-destructive" />}
        destructive
        disabled={busy}
        onPress={() => setConfirmDelete(true)}
      />
      {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
      {confirmDelete && (
        <>
          <Text>
            {t(
              'Deleting signs out your devices, cancels your events and removes your personal data. Calendar cleanup can take up to 7 days or need support.',
            )}
          </Text>
          <Text accessibilityRole="alert">
            {t(
              'This cannot be undone. Your local private plan, profile and saved group access will also be removed. Export first if you want a copy.',
            )}
          </Text>
          <Button
            variant="destructive"
            disabled={busy}
            onPress={() => {
              setBusy(true);
              setError('');
              void requestDeletion()
                .then(async () => {
                  await store.clearDeletedSocialData();
                  await clearProfile();
                  await acknowledgeLocalDeletion();
                })
                .catch((value) =>
                  setError(
                    value instanceof Error
                      ? value.message
                      : 'Deletion could not be confirmed. Check its progress.',
                  ),
                )
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Confirm permanent deletion')}</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={() => setConfirmDelete(false)}>
            <Text>{t('Keep my data')}</Text>
          </Button>
        </>
      )}
    </View>
  );
}

async function acknowledgeLocalDeletion() {
  const key = `socialDeletion:${new URL(BACKEND_URL).origin}`;
  const marker = await readState<DeletionMarker>(key);
  if (!marker?.receipt) throw Error('The deletion receipt must be saved before local completion.');
  await writeState(key, { ...marker, localCleared: true });
  if (!(await readState<DeletionMarker>(key))?.localCleared)
    throw Error('Local cleanup could not be verified.');
}
type DeletionMarker = {
  version: number;
  operationId: string;
  createdAt: number;
  receipt?: string;
  localCleared?: boolean;
};
function DeletionProgress() {
  const { t } = useTranslation(),
    { requestDeletion } = useSocial(),
    store = useStore(
      useShallow((state) => ({
        clearDeletedSocialData: state.clearDeletedSocialData,
      })),
    ),
    { clearProfile } = useProfile();
  const [marker, setMarker] = useState<DeletionMarker | null>(null),
    [status, setStatus] = useState<{ state: string; phase: string; problem: string | null } | null>(
      null,
    );
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const address = BACKEND_URL;
    const client = new ConvexHttpClient(address, {
      logger: false,
      fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(12000) }),
    });
    async function refresh() {
      try {
        const next = await readState<DeletionMarker>(`socialDeletion:${new URL(address).origin}`);
        if (!live) return;
        setMarker(next);
        if (next?.receipt) {
          const progress = await client.query(
            makeFunctionReference<'query'>('personalDeletion:status'),
            { receipt: next.receipt },
          );
          if (live) {
            setStatus(progress);
            setError('');
          }
        }
      } catch {
        if (live) setError('Deletion progress is unavailable. Your saved request is preserved.');
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  if (!marker) return null;
  return (
    <Card className="gap-3 p-5">
      <Text className="text-lg font-semibold">{t('Deletion progress')}</Text>
      <Text>
        {t(
          status?.state === 'complete' && !marker.localCleared
            ? 'Server cleanup finished. Clear this device’s saved data to finish here.'
            : status?.state === 'complete'
              ? 'Your Gaute data has been deleted.'
              : status?.state === 'blocked'
                ? 'Contact support to finish deletion. Your profile is disabled.'
                : marker.receipt
                  ? 'Deletion is accepted. Cleanup continues while the app is closed.'
                  : 'Your deletion request is saved. Its acceptance has not been confirmed; sharing remains disabled.',
        )}
      </Text>
      {status?.phase.startsWith('calendar-') && status.state !== 'complete' && (
        <Text>{t('Removing calendar entries. This can take up to 7 days.')}</Text>
      )}
      {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
      <Button
        variant="outline"
        disabled={busy}
        onPress={() => {
          setBusy(true);
          setError('');
          void requestDeletion()
            .then(async () => {
              await store.clearDeletedSocialData();
              await clearProfile();
              await acknowledgeLocalDeletion();
            })
            .catch(() =>
              setError(
                'Deletion could not be confirmed. Your request and local sharing restriction are preserved.',
              ),
            )
            .finally(() => setBusy(false));
        }}
      >
        <Text>{t('Retry request and clear local data')}</Text>
      </Button>
    </Card>
  );
}

function DataRequests() {
  const { backend } = useSocial(),
    { t } = useTranslation();
  const requests = useSocialQuery(makeFunctionReference<'query'>('personalData:requests'), {});
  const [composing, setComposing] = useState(false);
  const [kind, setKind] = useState<'access' | 'correction'>('access'),
    [draft, setDraft] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  // Retain the same request identifier on failure; an uncertain response cannot
  // generate duplicate support tickets when the user retries.
  const [operation, setOperation] = useState(() => uniqueId());
  return (
    <SettingsSection title={t('Data requests')}>
      <MenuListItem
        title={t(composing ? 'Cancel' : 'Contact about my data')}
        icon={<Icon as={Mail} size={20} />}
        accessibilityState={{ expanded: composing }}
        onPress={() => setComposing(!composing)}
        disabled={busy}
      />
      {composing ? (
        <>
          <Text>{t('Only you and Gaute support can read this request.')}</Text>
          <View className="flex-row gap-2">
            {(['access', 'correction'] as const).map((value) => (
              <Button
                key={value}
                disabled={busy}
                variant={kind === value ? 'secondary' : 'outline'}
                onPress={() => {
                  if (kind !== value) {
                    setKind(value);
                    setOperation(uniqueId());
                  }
                }}
              >
                <Text>{t(value === 'access' ? 'Data access' : 'Correction')}</Text>
              </Button>
            ))}
          </View>
          <Input
            accessibilityLabel={t('Describe your data request')}
            value={draft}
            editable={!busy}
            onChangeText={(value) => {
              setDraft(value);
              setOperation(uniqueId());
            }}
            maxLength={1000}
            multiline
          />
          <Button
            disabled={busy || !draft.trim()}
            onPress={() => {
              if (!backend) return;
              setBusy(true);
              setError('');
              void backend
                .mutation(makeFunctionReference<'mutation'>('personalData:request'), {
                  operationId: operation,
                  kind,
                  message: draft,
                })
                .then(() => {
                  setDraft('');
                  setComposing(false);
                  setOperation(uniqueId());
                })
                .catch((value) =>
                  setError(value instanceof Error ? value.message : 'Request unavailable.'),
                )
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t(busy ? 'Sending…' : 'Submit data request')}</Text>
          </Button>
        </>
      ) : null}
      {!!(error || requests.error) && (
        <Text accessibilityRole="alert">{t(error || requests.error)}</Text>
      )}
      {(requests.data ?? []).map(
        (request: {
          id: string;
          kind: string;
          state: string;
          message: string;
          response: string | null;
        }) => (
          <View key={request.id} className="gap-2 border-t border-border pt-3">
            <Text>
              {t(request.kind === 'access' ? 'Data access' : 'Correction')} ·{' '}
              {t(request.state === 'open' ? 'Awaiting support' : 'Resolved')}
            </Text>
            <Text>{request.message}</Text>
            {!!request.response && <Text>{request.response}</Text>}
          </View>
        ),
      )}
    </SettingsSection>
  );
}
