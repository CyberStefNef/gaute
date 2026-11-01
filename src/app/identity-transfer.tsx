import { useShallow } from 'zustand/react/shallow';
import { BACKEND_URL } from '@/lib/backend-url';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { SocialEntry } from '@/components/social-entry';
import { useSocial } from '@/lib/social-context';
import { useIdentityRestoration } from '@/lib/use-identity-restoration';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { identityPairTarget } from '@/lib/identity-links';
import { readState, writeState } from '@/lib/storage';
const origin = BACKEND_URL;
const key = `identityPairTarget:${new URL(origin).origin}`;
type Claim = {
  id: string;
  expectedDestination: string;
  confirmation: string;
  fromPersonId?: string | null;
};
export default function IdentityTransfer() {
  const params = useLocalSearchParams<{ claim?: string; '#'?: string }>(),
    url = Linking.useLinkingURL();
  const social = useSocial(),
    store = useStore(
      useShallow((state) => ({
        archiveIdentity: state.archiveIdentity,
        ready: state.ready,
      })),
    ),
    restoreIdentity = useIdentityRestoration(),
    { t } = useTranslation();
  const { identityRuntime } = social;
  const [claim, setClaim] = useState<Claim | null>(null),
    [state, setState] = useState(''),
    [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  let target: { id: string; token: string } | null = null;
  try {
    target = identityPairTarget(params, Platform.OS === 'web' ? window.location.hash : '', url);
  } catch {
    /* No acceptance on preview. */
  }
  const incomingId = target?.id;
  useEffect(() => {
    let alive = true;
    void readState<Claim>(key)
      .then((row) => {
        if (alive) {
          setClaim(row);
          setDone(false);
          setState('');
          if (row && incomingId && row.id !== incomingId)
            setError('Finish or cancel the saved pairing before using this new link.');
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [incomingId]);
  useEffect(() => {
    if (!claim || done) return;
    let alive = true;
    const poll = () =>
      void identityRuntime()
        .identityPairStatus(claim.id)
        .then((value) => {
          if (alive) setState(value.state);
        })
        .catch(() => {});
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [claim, done, identityRuntime]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Pairing unavailable.');
    } finally {
      setBusy(false);
    }
  }
  async function claimDestination() {
    if (!target) throw Error('Pairing unavailable.');
    const runtime = identityRuntime(),
      previous = await readState<{ personId?: string }>(`socialIdentity:${new URL(origin).origin}`);
    if (!(await runtime.pendingIdentityTransition()) && previous?.personId)
      await store.archiveIdentity(origin, previous.personId);
    await runtime.prepareIdentityTransition('pair');
    await social.refreshTransition();
    const destination = await runtime.explicitPairDestination();
    const value = await runtime.claimIdentityPair(target.id, target.token);
    const next: Claim = {
      id: target.id,
      expectedDestination: destination.personId,
      confirmation: value.confirmation,
      fromPersonId: previous?.personId ?? null,
    };
    await writeState(key, next);
    if (JSON.stringify(await readState(key)) !== JSON.stringify(next))
      throw Error('Pairing confirmation could not be saved. The source remains usable.');
    setClaim(next);
  }
  return (
    <Screen>
      <ScreenHeader title={t('Continue your Gaute')} />
      <ScreenScroll>
        <Card className="gap-3 p-4">
          <Text>
            {t(
              'Compare the code with your original device and approve there. Your current profile stays saved.',
            )}
          </Text>
          {!claim && target && Platform.OS === 'web' && (
            <Button
              variant="outline"
              onPress={() =>
                void run(async () => {
                  await Linking.openURL(
                    'gaute:///identity-transfer?' +
                      new URLSearchParams({ claim: `${target!.id}.${target!.token}` }),
                  );
                })
              }
            >
              <Text>{t('Continue in the installed app')}</Text>
            </Button>
          )}
          {!claim ? (
            !target ? (
              <Text>{t('Pairing unavailable.')}</Text>
            ) : (
              <>
                <SocialEntry requireName={false}>
                  <Button
                    disabled={busy || !store.ready}
                    onPress={() => void run(claimDestination)}
                  >
                    <Text>{t('Connect this device')}</Text>
                  </Button>
                </SocialEntry>
                {!social.backend && (
                  <>
                    <Text>
                      {t('Continue on this device, then approve on your original device.')}
                    </Text>
                    <Button
                      disabled={busy || social.busy || !store.ready}
                      onPress={() => void run(claimDestination)}
                    >
                      <Text>{t('Restore with this device pairing')}</Text>
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onPress={() =>
                        void run(async () => {
                          const destination = await identityRuntime().identityDestination();
                          await restoreIdentity(destination.personId, destination.displayName);
                          await writeState(key, null);
                          setClaim(null);
                          setDone(true);
                        })
                      }
                    >
                      <Text>{t('Keep this profile')}</Text>
                    </Button>
                  </>
                )}
              </>
            )
          ) : done ? (
            <Text accessibilityLiveRegion="polite">
              {t('Your profile is ready. Other saved profiles are in Settings.')}
            </Text>
          ) : (
            <>
              <Text>{t('Compare this code on both devices')}</Text>
              <Text selectable className="text-2xl font-bold">
                {claim.confirmation}
              </Text>
              <Text>
                {t(
                  state === 'approved' || state === 'completed'
                    ? 'Ready to continue'
                    : state === 'expired'
                      ? 'Link expired'
                      : state === 'cancelled'
                        ? 'Pairing cancelled'
                        : 'Waiting for approval on your other device',
                )}
              </Text>
              {['approved', 'completed'].includes(state) && (
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      const runtime = identityRuntime();
                      await runtime.prepareIdentityTransition('pair');
                      await social.refreshTransition();
                      const result = await runtime.acknowledgeIdentityPair(
                        claim.id,
                        claim.expectedDestination,
                      );
                      const destination = await runtime.identityDestination();
                      if (result.personId !== destination.personId)
                        throw Error('The authorized destination changed. Review again.');
                      await restoreIdentity(destination.personId, destination.displayName);
                      await writeState(key, null);
                      setDone(true);
                    })
                  }
                >
                  <Text>{t('Use this profile')}</Text>
                </Button>
              )}
              {['expired', 'cancelled'].includes(state) && (
                <Button
                  disabled={busy}
                  variant="outline"
                  onPress={() =>
                    void run(async () => {
                      if (
                        claim.fromPersonId !== undefined &&
                        claim.fromPersonId !== claim.expectedDestination
                      ) {
                        const destination = await identityRuntime().identityDestination();
                        await restoreIdentity(destination.personId, destination.displayName);
                      } else await identityRuntime().cancelIdentityTransition();
                      await social.refreshTransition();
                      await writeState(key, null);
                      setClaim(null);
                      await social.connect();
                    })
                  }
                >
                  <Text>{t('Keep my current profile')}</Text>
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
