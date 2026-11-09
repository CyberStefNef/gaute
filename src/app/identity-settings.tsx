import { useShallow } from 'zustand/react/shallow';
import { copyText } from '@/lib/clipboard';
import { BACKEND_URL } from '@/lib/backend-url';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import QRCode from 'react-native-qrcode-svg';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Card } from '@/components/ui/card';
import { MenuListItem } from '@/components/ui/menu-list';
import { SettingsSection } from '@/components/settings-section';
import { SettingToggle } from '@/components/setting-toggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { useIdentityRestoration } from '@/lib/use-identity-restoration';
import { useTranslation } from '@/lib/language';
import { usePrivateSync, useSyncVersions } from '@/components/private-sync-bridge';
import { identityPairLink } from '@/lib/identity-links';
import { shareLink } from '@/lib/link-actions';
import { readState, writeState } from '@/lib/storage';
import {
  mergedGroupDraftKey,
  mergedGroupDraftIndex,
  removeMergedGroupDraft,
  type MergedGroupDraft,
} from '@/lib/merged-group-drafts';
import type { SharedSession } from '@/lib/shared-protocol';
import { type IdentityTransition } from '@/lib/identity-transition';
import { useAppNavigation } from '@/lib/use-app-navigation';
const ref = (name: string) => makeFunctionReference<'query'>(name);
const mutation = (name: string) => makeFunctionReference<'mutation'>(name);
const origin = BACKEND_URL;
const sourceOfferKey = `identitySession:${new URL(origin).origin}:source-offer`;
type Offer = { id: string; token: string; expiresAt: number; mode: 'transfer' | 'sync' };
export default function IdentitySettings() {
  const navigation = useAppNavigation();
  const social = useSocial(),
    store = useStore(
      useShallow((state) => ({
        archiveIdentity: state.archiveIdentity,
        groupVaultProofs: state.groupVaultProofs,
        importGroupAccess: state.importGroupAccess,
        pendingChanges: state.pendingChanges,
        ready: state.ready,
        resumeMergedGroupDraft: state.resumeMergedGroupDraft,
        selectIdentityGroupAccess: state.selectIdentityGroupAccess,
        shared: state.shared,
      })),
    ),
    restoreIdentity = useIdentityRestoration(),
    { t, locale } = useTranslation();
  const { client: sync, status: syncStatus } = usePrivateSync();
  const versions = useSyncVersions();
  const memberships = useSocialQuery(ref('identity:groupMemberships'), {});
  const linkedProviders = useSocialQuery(ref('identity:linkedProviders'), {});
  const choices = useSocialQuery(ref('identity:choices'), {}),
    sessions = useSocialQuery(ref('identity:sessions'), {});
  const { identityRuntime } = social;
  const [recovery, setRecovery] = useState<{
    google: boolean;
    apple: boolean;
    groupVault: boolean;
  } | null>(null);
  const [editingDevice, setEditingDevice] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [deviceName, setDeviceName] = useState('');
  const [offer, setOffer] = useState<Offer | null>(null),
    [pairStatus, setPairStatus] = useState<{ state: string; confirmation: string | null } | null>(
      null,
    );
  const [pending, setPending] = useState<IdentityTransition | null>(null),
    [destination, setDestination] = useState<{ personId: string; displayName: string } | null>(
      null,
    );
  const [groupDrafts, setGroupDrafts] = useState<MergedGroupDraft[]>([]);
  const [select, setSelect] = useState<{ id: string; displayName: string } | null>(null);
  const backend = social.backend;
  const current = social.state?.status === 'active' ? social.state.personId : null;
  useEffect(() => {
    let alive = true;
    if (current)
      void readState<MergedGroupDraft[]>(mergedGroupDraftIndex(new URL(origin).origin, current))
        .then((rows) => {
          if (alive) setGroupDrafts(rows ?? []);
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [current]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Action unavailable.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let alive = true;
    void new ConvexHttpClient(origin, { logger: false })
      .query(ref('identity:recovery'), {})
      .then((value) => {
        if (alive) setRecovery(value);
      })
      .catch(() => {});
    void readState<Offer>(sourceOfferKey)
      .then((value) => {
        if (alive && value) setOffer(value);
      })
      .catch(() => {});
    void identityRuntime()
      .pendingIdentityTransition()
      .then((value) => {
        if (alive) setPending(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [identityRuntime]);
  useEffect(() => {
    if (!offer) return;
    let alive = true;
    const poll = () =>
      void identityRuntime()
        .identityPairStatus(offer.id)
        .then((value) => {
          if (alive) setPairStatus(value);
        })
        .catch(async () => {
          try {
            const receipt = await new ConvexHttpClient(origin, { logger: false }).query(
              ref('identity:pairReceipt'),
              { id: offer.id, token: offer.token },
            );
            if (alive && receipt.state !== 'pending')
              setPairStatus({ state: receipt.state, confirmation: null });
          } catch {
            /* Keep the source's saved state; an unavailable connection is not completion. */
          }
        });
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [offer, identityRuntime]);
  async function saveCurrent() {
    if (current) await store.archiveIdentity(origin, current);
    else {
      const saved = await readState<{ personId?: string }>(
        `socialIdentity:${new URL(origin).origin}`,
      );
      if (saved?.personId) await store.archiveIdentity(origin, saved.personId);
    }
  }
  async function restore(personId: string, name: string) {
    await restoreIdentity(personId, name);
    setPending(null);
    setDestination(null);
    setSelect(null);
    setMessage('Profile restored.');
  }
  const pairLink = offer ? identityPairLink(offer.id, offer.token, origin) : '';
  return (
    <Screen>
      <ScreenHeader title={t('Backup & sync')} />
      <ScreenScroll contentContainerStyle={{ gap: 16 }}>
        {(!backend ||
          (pending && pending.kind !== 'offer') ||
          recovery?.google ||
          recovery?.apple ||
          linkedProviders.data?.google ||
          linkedProviders.data?.apple) && (
          <Card className="gap-3 p-4">
            {linkedProviders.data?.google && (
              <Text>{t('Google recovery is connected to this profile.')}</Text>
            )}
            {linkedProviders.data?.apple && (
              <Text>{t('Apple recovery is connected to this profile.')}</Text>
            )}
            {pending && pending.kind !== 'offer' ? (
              <>
                <Text accessibilityRole="alert">
                  {t('Finish profile setup to resume sharing.')}
                </Text>
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(async () =>
                      setDestination(await identityRuntime().identityDestination()),
                    )
                  }
                >
                  <Text>{t('Review authorized profile')}</Text>
                </Button>
                {destination && (
                  <>
                    <Text>
                      {t('Authorized profile')}: {destination.displayName || t('Unnamed profile')}
                    </Text>
                    <Button
                      disabled={busy}
                      onPress={() =>
                        void run(() => restore(destination.personId, destination.displayName))
                      }
                    >
                      <Text>{t('Use this profile')}</Text>
                    </Button>
                  </>
                )}
                <Button
                  variant="outline"
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      await identityRuntime().cancelIdentityTransition();
                      await social.refreshTransition();
                      setPending(null);
                      await social.connect();
                    })
                  }
                >
                  <Text>{t('Cancel profile setup')}</Text>
                </Button>
              </>
            ) : (
              <>
                {!backend && (
                  <Button disabled={busy || social.busy} onPress={() => void social.connect()}>
                    <Text>{t(social.busy ? 'Connecting…' : 'Connect this device')}</Text>
                  </Button>
                )}
                {(['google', 'apple'] as const)
                  .filter((provider) => recovery?.[provider])
                  .map((provider) => (
                    <Button
                      key={provider}
                      variant="outline"
                      disabled={busy || Boolean(pending) || !store.ready || !recovery?.[provider]}
                      onPress={() =>
                        void run(async () => {
                          if (backend) {
                            await backend!.mutation(mutation('identity:saveGroups'), {
                              proofs: await store.groupVaultProofs(),
                            });
                          }
                          await saveCurrent();
                          const runtime = identityRuntime();
                          await runtime.prepareIdentityTransition('provider');
                          await social.refreshTransition();
                          setPending(await runtime.pendingIdentityTransition());
                          await runtime.recoverIdentity(provider);
                          setDestination(await runtime.identityDestination());
                        })
                      }
                    >
                      <Text>
                        {t(provider === 'google' ? 'Continue with Google' : 'Continue with Apple')}
                      </Text>
                    </Button>
                  ))}
                {recovery && !recovery.google && !recovery.apple && (
                  <Text className="text-sm text-muted-foreground">
                    {t('Some recovery options are unavailable.')}
                  </Text>
                )}
              </>
            )}
          </Card>
        )}
        {(!pending || pending.kind === 'offer') && (backend || offer) && (
          <>
            <SettingsSection title={t('Use another device')}>
              {offer ? (
                <Text>
                  {t('Sync keeps both devices connected. Transfer signs out this device.')}
                </Text>
              ) : null}
              {(['sync', 'transfer'] as const).map((mode) => (
                <MenuListItem
                  key={mode}
                  title={t(mode === 'transfer' ? 'Move to another device' : 'Add a synced device')}
                  disabled={busy || !recovery?.groupVault || Boolean(offer)}
                  onPress={() =>
                    void run(async () => {
                      if (store.shared && store.pendingChanges)
                        throw Error(
                          'Sync your pending group changes before transferring or pairing.',
                        );
                      await backend!.flushPrivacy();
                      if (
                        backend!.getVisitJournal()?.getSnapshot().pending.length ||
                        backend!.getPrivacy()?.getSnapshot().pending.length
                      )
                        throw Error(
                          'Sync or review pending history and privacy changes before pairing.',
                        );
                      await saveCurrent();
                      await backend!.mutation(mutation('identity:saveGroups'), {
                        proofs: await store.groupVaultProofs(),
                      });
                      await sync?.enable();
                      if (!sync || sync.getSnapshot().conflict || sync.getSnapshot().error)
                        throw Error(
                          'Resolve private synchronization before pairing another device.',
                        );
                      const next = {
                        ...(await backend!.mutation(mutation('identity:offer'), { mode })),
                        mode,
                      };
                      await writeState(sourceOfferKey, next);
                      if (JSON.stringify(await readState(sourceOfferKey)) !== JSON.stringify(next))
                        throw Error('The pairing source could not be saved. Nothing was revoked.');
                      setOffer(next);
                    })
                  }
                />
              ))}
              {offer && (
                <>
                  <View
                    accessible
                    accessibilityLabel={t('Device pairing QR code')}
                    className="self-center rounded-xl bg-white p-3"
                  >
                    <QRCode value={pairLink} size={180} />
                  </View>
                  <Button
                    variant="outline"
                    onPress={() =>
                      void run(async () => {
                        await copyText(pairLink);
                        setMessage('Pairing link copied. It expires after three minutes.');
                      })
                    }
                  >
                    <Text>{t('Copy pairing link')}</Text>
                  </Button>
                  <Button
                    variant="outline"
                    onPress={() =>
                      void run(async () => {
                        if (!(await shareLink(pairLink, t('Continue your Gaute'))))
                          throw Error('Use Copy pairing link on this browser.');
                      })
                    }
                  >
                    <Text>{t('Share pairing link')}</Text>
                  </Button>
                  <Text>
                    {t(
                      pairStatus?.state === 'claimed'
                        ? 'Confirm the code below'
                        : pairStatus?.state === 'completed'
                          ? 'Device connected'
                          : pairStatus?.state === 'expired'
                            ? 'Link expired'
                            : pairStatus?.state === 'cancelled'
                              ? 'Pairing cancelled'
                              : 'Waiting for your other device',
                    )}
                  </Text>
                  {pairStatus?.confirmation && (
                    <Text selectable className="text-2xl font-bold">
                      {pairStatus.confirmation}
                    </Text>
                  )}
                  {pairStatus?.state === 'claimed' && (
                    <Button
                      disabled={busy}
                      onPress={() =>
                        void run(async () => {
                          if (store.pendingChanges)
                            throw Error('Sync pending group changes before approving.');
                          await backend!.flushPrivacy();
                          if (
                            backend!.getVisitJournal()?.getSnapshot().pending.length ||
                            backend!.getPrivacy()?.getSnapshot().pending.length
                          )
                            throw Error(
                              'Sync or review pending history and privacy changes before approving.',
                            );
                          await saveCurrent();
                          await sync?.sync();
                          if (sync?.getSnapshot().conflict || sync?.getSnapshot().error)
                            throw Error('Resolve private synchronization before approving.');
                          const runtime = identityRuntime();
                          await runtime.prepareIdentityTransition('offer');
                          setPending(await runtime.pendingIdentityTransition());
                          await social.refreshTransition();
                          await runtime.approveIdentityPair(offer.id, pairStatus.confirmation!);
                        })
                      }
                    >
                      <Text>{t('The codes match — approve')}</Text>
                    </Button>
                  )}
                  {!['completed', 'expired', 'cancelled'].includes(pairStatus?.state || '') && (
                    <Button
                      variant="outline"
                      onPress={() =>
                        void run(async () => {
                          await identityRuntime().cancelIdentityPair(offer.id);
                          if (pending?.kind === 'offer')
                            await identityRuntime().cancelIdentityTransition();
                          await social.refreshTransition();
                          await writeState(sourceOfferKey, null);
                          setPending(null);
                          await social.connect();
                          setOffer(null);
                          setPairStatus(null);
                        })
                      }
                    >
                      <Text>{t('Cancel pairing')}</Text>
                    </Button>
                  )}
                  {['completed', 'expired', 'cancelled'].includes(pairStatus?.state || '') && (
                    <Button
                      variant="outline"
                      onPress={() =>
                        void run(async () => {
                          if (pending?.kind === 'offer') {
                            await identityRuntime().finishSourceIdentityPair(offer.id, offer.token);
                          }
                          await writeState(sourceOfferKey, null);
                          await social.refreshTransition();
                          setPending(null);
                          setOffer(null);
                          setPairStatus(null);
                          await social.connect();
                        })
                      }
                    >
                      <Text>{t('Done')}</Text>
                    </Button>
                  )}
                </>
              )}
            </SettingsSection>
            {!pending && (
              <>
                <SettingsSection>
                  <SettingToggle
                    label={t('Sync across devices')}
                    checked={syncStatus.enabled}
                    disabled={busy || syncStatus.busy || !sync}
                    busy={syncStatus.busy}
                    onPress={() =>
                      void run(async () => {
                        if (syncStatus.enabled) await sync!.disable();
                        else await sync!.enable();
                      })
                    }
                  />
                  {syncStatus.conflict && (
                    <>
                      <Text accessibilityRole="alert">
                        {t(
                          'Both versions have changes. Your device version is preserved before restoring the cloud version.',
                        )}
                      </Text>
                      <Button disabled={busy} onPress={() => void sync?.resolve('cloud')}>
                        <Text>{t('Restore cloud version')}</Text>
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onPress={() => void sync?.resolve('local')}
                      >
                        <Text>{t('Keep this device version')}</Text>
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    className="self-start px-0"
                    disabled={busy}
                    accessibilityState={{ expanded: showVersions }}
                    onPress={() => {
                      setShowVersions(!showVersions);
                      if (!showVersions) void run(versions.refresh);
                    }}
                  >
                    <Text>{t('Review saved device versions')}</Text>
                  </Button>
                  {(showVersions ? versions.versions : []).map((version) => (
                    <View key={version.id} className="gap-2">
                      <Text>
                        {new Date(version.savedAt).toLocaleString(locale)} ·{' '}
                        {t('%{count} plan stops', { count: version.data.plan.length })}
                      </Text>
                      <Button
                        variant="outline"
                        disabled={busy || syncStatus.busy}
                        onPress={() =>
                          void run(async () => {
                            await sync?.restoreLocal(version.data);
                            await versions.refresh();
                            setMessage(
                              'Saved version restored on this device. Review synchronization before replacing cloud data.',
                            );
                          })
                        }
                      >
                        <Text>{t('Restore this saved version')}</Text>
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy || syncStatus.busy}
                        onPress={() => void run(() => versions.remove(version.id))}
                      >
                        <Text>{t('Remove this saved version')}</Text>
                      </Button>
                    </View>
                  ))}
                  {!!syncStatus.error && (
                    <Text accessibilityRole="alert">{t(syncStatus.error)}</Text>
                  )}
                </SettingsSection>
                {(groupDrafts.length > 0 || (choices.data?.length ?? 0) > 1) && (
                  <Card className="gap-3 p-4">
                    {groupDrafts.map((draft) => (
                      <View key={draft.sourceId} className="gap-2">
                        <Text>
                          {t('Pending merged group work')} · {draft.memberName} · {draft.count}
                        </Text>

                        <Button
                          disabled={busy}
                          onPress={() =>
                            void run(async () => {
                              if (!current || !backend)
                                throw Error('Connect the merged profile first.');
                              const scope = new URL(origin).origin;
                              const saved = await readState<SharedSession>(
                                mergedGroupDraftKey(scope, current, draft.sourceId),
                              );
                              if (!saved)
                                throw Error('This saved group draft needs storage recovery.');
                              const access = (await backend.restoredGroupAccess()).find(
                                (row) =>
                                  row.token === saved.token && row.memberId === saved.memberId,
                              );
                              if (!access)
                                throw Error(
                                  'The original membership no longer permits replay. Your draft is preserved.',
                                );
                              await store.resumeMergedGroupDraft(saved, access);
                              await removeMergedGroupDraft(scope, current, draft.sourceId, {
                                readState,
                                writeState,
                              });
                              setGroupDrafts((rows) =>
                                rows.filter((row) => row.sourceId !== draft.sourceId),
                              );
                              navigation.open('/tonight');
                            })
                          }
                        >
                          <Text>{t('Review and resume original group work')}</Text>
                        </Button>
                      </View>
                    ))}
                    <Text className="text-lg font-semibold">{t('Your profiles')}</Text>

                    {(choices.data ?? []).map(
                      (row: { id: string; displayName: string; current: boolean }) => (
                        <Button
                          key={row.id}
                          variant="outline"
                          disabled={busy || row.current}
                          onPress={() => setSelect(row)}
                        >
                          <Text>
                            {row.displayName || t('Unnamed profile')}
                            {row.current ? ` · ${t('Current')}` : ''}
                          </Text>
                        </Button>
                      ),
                    )}
                    {select && (
                      <>
                        <Text>
                          {t('Switch to')}: {select.displayName || t('Unnamed profile')}
                        </Text>
                        <Text>{t('Your current profile and unsent changes stay saved.')}</Text>
                        <Button
                          disabled={busy}
                          onPress={() =>
                            void run(async () => {
                              if (!current) return;
                              await saveCurrent();
                              const runtime = identityRuntime();
                              await runtime.prepareIdentityTransition('switch');
                              await social.refreshTransition();
                              setPending(await runtime.pendingIdentityTransition());
                              await runtime.selectIdentityProfile(select.id, current);
                              await restore(select.id, select.displayName);
                            })
                          }
                        >
                          <Text>{t('Confirm profile switch')}</Text>
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onPress={() =>
                            navigation.open({
                              pathname: '/identity-merge',
                              params: { source: select.id },
                            })
                          }
                        >
                          <Text>{t('Review merging into my current profile')}</Text>
                        </Button>
                        <Button variant="outline" onPress={() => setSelect(null)}>
                          <Text>{t('Cancel')}</Text>
                        </Button>
                      </>
                    )}
                  </Card>
                )}
                {(memberships.data?.length ?? 0) > 0 && (
                  <SettingsSection title={t('Group memberships')}>
                    {(memberships.data ?? []).map(
                      (row: { linkId: string; memberName: string; administrator: boolean }) => (
                        <Button
                          key={row.linkId}
                          variant="outline"
                          disabled={busy || Boolean(store.pendingChanges)}
                          onPress={() =>
                            void run(async () => {
                              const access = await backend!.query(
                                ref('identity:groupMembershipAccess'),
                                { linkId: row.linkId },
                              );
                              await store.selectIdentityGroupAccess(access);
                              setMessage('Your selected group membership is ready.');
                            })
                          }
                        >
                          <Text>
                            {row.memberName || t('Unnamed membership')}
                            {row.administrator ? ` · ${t('Organizer')}` : ''}
                          </Text>
                        </Button>
                      ),
                    )}
                  </SettingsSection>
                )}
                <View className="gap-3 border-b border-border py-5">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="min-w-0 flex-1 text-lg font-semibold">
                      {t('Your devices')}
                    </Text>
                    <Button
                      variant="ghost"
                      size="sm"
                      accessibilityState={{ expanded: editingDevice }}
                      onPress={() => setEditingDevice(!editingDevice)}
                    >
                      <Text>{t(editingDevice ? 'Cancel' : 'Rename device')}</Text>
                    </Button>
                  </View>
                  {editingDevice && (
                    <>
                      <Input
                        accessibilityLabel={t('This device name')}
                        value={deviceName}
                        maxLength={60}
                        onChangeText={setDeviceName}
                      />
                      <Button
                        disabled={busy || !deviceName.trim()}
                        onPress={() =>
                          void run(async () => {
                            await backend!.mutation(mutation('identity:renameSession'), {
                              label: deviceName,
                            });
                            setMessage('Device name saved.');
                            setEditingDevice(false);
                          })
                        }
                      >
                        <Text>{t('Save device name')}</Text>
                      </Button>
                    </>
                  )}
                  {(sessions.data ?? []).map(
                    (row: { id: string; label: string; current: boolean }) => (
                      <View
                        key={row.id}
                        className="flex-row flex-wrap items-center justify-between gap-2"
                      >
                        <Text>
                          {row.label}
                          {row.current ? ` · ${t('This device')}` : ''}
                        </Text>
                        {!row.current && (
                          <Button
                            variant="outline"
                            disabled={busy}
                            onPress={() =>
                              void run(async () => {
                                await backend!.mutation(mutation('identity:saveGroups'), {
                                  proofs: await store.groupVaultProofs(),
                                });
                                await backend!.mutation(mutation('identity:revokeSession'), {
                                  id: row.id,
                                });
                                await store.importGroupAccess(await backend!.restoredGroupAccess());
                                setMessage('Device signed out.');
                              })
                            }
                          >
                            <Text>{t('Sign out')}</Text>
                          </Button>
                        )}
                      </View>
                    ),
                  )}
                </View>
              </>
            )}
          </>
        )}
        {!!message && <Text accessibilityLiveRegion="polite">{t(message)}</Text>}
        {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
      </ScreenScroll>
    </Screen>
  );
}
