import { useState } from 'react';
import { View } from 'react-native';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import MoreHorizontal from 'lucide-react-native/icons/ellipsis';
import { useShallow } from 'zustand/react/shallow';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { CITIES } from '@/lib/cities';
import { useTranslation } from '@/lib/language';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { uniqueId } from '@/lib/unique-id';
import { PersonAvatar } from './person-avatar';
import { PlanOptions } from './plan-options';
import { StopStrip } from './stop-strip';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

type Visibility = 'closed' | 'friends' | 'public';
const VISIBILITY_LABELS: Record<Visibility, string> = {
  closed: 'Only invited',
  friends: 'Friends',
  public: 'Anyone nearby',
};
const message = (value: unknown, fallback: string) =>
  value instanceof Error ? value.message : fallback;

function useJoin() {
  const { backend, transition } = useSocial();
  const navigation = useAppNavigation();
  const me = useSocialQuery(api.people.me, {});
  const { joinShared, ready, pendingChanges } = useStore(
    useShallow((state) => ({
      joinShared: state.joinShared,
      ready: state.ready,
      pendingChanges: state.pendingChanges,
    })),
  );
  return async (id: Id<'openEvenings'>) => {
    if (!backend || !me.data) return;
    if (!me.data.displayName.trim()) {
      navigation.open('/account');
      return;
    }
    // The same checks as an invitation, before the approval is used.
    if (pendingChanges) throw new Error('Sync your pending changes before joining another group.');
    if (!ready || transition) throw new Error('Action unavailable.');
    const { token } = await backend.mutation(api.openEvenings.join, { id });
    await joinShared(token, me.data.displayName);
    navigation.open('/tonight');
  };
}

/** Tonight: the admin chooses who can join. Only invited is the default. */
export function WhoCanJoin() {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const { currentGroupProof, city } = useStore(
    useShallow((state) => ({
      currentGroupProof: state.currentGroupProof,
      city: state.city,
      // Selected so a group, membership or read-only change re-renders.
      shareUrl: state.shareUrl,
      memberId: state.currentMemberId,
      readonly: state.readonly,
    })),
  );
  // Read on every render: the store's proof follows group and membership
  // changes, and the query re-subscribes only when its value changes.
  let proof: { token: string; memberToken: string } | null = null;
  try {
    proof = currentGroupProof();
  } catch {
    proof = null;
  }
  const status = useSocialQuery(
    api.openEvenings.status,
    proof ?? { token: '', memberToken: '' },
    Boolean(proof),
  );
  const [explaining, setExplaining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!proof || !status.data?.admin) return null;
  const current = status.data.visibility;
  async function choose(visibility: Visibility) {
    if (!backend || !proof || visibility === current) return;
    setBusy(true);
    setError('');
    try {
      await backend.mutation(api.openEvenings.setVisibility, { ...proof, visibility, city });
    } catch (value) {
      setError(message(value, 'Action unavailable.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-1">
      <View className="min-h-11 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Text className="min-w-0 shrink text-sm">{t('Who can join')}</Text>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !backend}
              accessibilityLabel={t('Who can join: %{v0}', { v0: t(VISIBILITY_LABELS[current]) })}
            >
              <Text>{t(VISIBILITY_LABELS[current])}</Text>
              <Icon as={ChevronDown} size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {(['closed', 'friends', 'public'] as const).map((value) => (
              <DropdownMenuItem
                key={value}
                disabled={value === 'public' && !status.data!.mayHostPublicly}
                onPress={() => (value === 'public' ? setExplaining(true) : void choose(value))}
              >
                <Text>{t(VISIBILITY_LABELS[value])}</Text>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </View>
      {!status.data.mayHostPublicly ? (
        <Text className="text-xs text-muted-foreground">
          {t('Anyone nearby needs an account that is a week old or a linked sign-in.')}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
      {explaining ? (
        <PlanOptions title={t('Let anyone nearby ask to join?')} close={() => setExplaining(false)}>
          <View className="gap-3 px-2 pb-2">
            <Text className="text-sm">
              {t(
                'People in %{v0} can see this evening’s area, next stop and how many are going. They cannot see names or your other stops.',
                { v0: CITIES[city]?.localName ?? city },
              )}
            </Text>
            <Text className="text-sm">
              {t(
                'You approve each request. People you approve see everything the group sees, like anyone with an invitation.',
              )}
            </Text>
            <Text className="text-sm text-muted-foreground">
              {t('Nobody’s live location is shown. You can close the evening again at any time.')}
            </Text>
            <Button
              onPress={() => {
                setExplaining(false);
                void choose('public');
              }}
            >
              <Text>{t('Let anyone nearby ask')}</Text>
            </Button>
            <Button variant="ghost" onPress={() => setExplaining(false)}>
              <Text>{t('Cancel')}</Text>
            </Button>
          </View>
        </PlanOptions>
      ) : null}
    </View>
  );
}

type FriendEvening = FunctionReturnType<typeof api.openEvenings.friends>[number];

/** Activity: friends who left their evening open, with a one-tap Join. */
export function FriendsOpenEvenings() {
  const evenings = useSocialQuery(api.openEvenings.friends, {});
  if (!evenings.data?.length) return null;
  return (
    <View>
      {evenings.data.map((evening) => (
        <FriendEveningRow key={evening.id} evening={evening} />
      ))}
    </View>
  );
}

function FriendEveningRow({ evening }: { evening: FriendEvening }) {
  const { t } = useTranslation();
  const join = useJoin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = evening.stops.findIndex((stop) => !stop.done);
  return (
    <View className="flex-row gap-3 border-b border-border py-3">
      <PersonAvatar name={evening.hostName} />
      <View className="min-w-0 flex-1 gap-2">
        <Text numberOfLines={1} className="font-semibold">
          {t('%{v0} · out now', { v0: evening.hostName })}
        </Text>
        {evening.stops.length ? (
          <StopStrip
            stops={evening.stops.map((stop, index) => ({
              key: stop.venueId + index,
              name: stop.venueName,
            }))}
            current={current < 0 ? undefined : current}
          />
        ) : null}
        <Text className="text-sm text-muted-foreground">
          {t(evening.visibility === 'public' ? 'Anyone can ask to join' : 'Friends can join')} ·{' '}
          {t('goingCount', { count: evening.going })}
        </Text>
        {evening.joined ? (
          <Text className="text-sm">{t('You are in this evening')}</Text>
        ) : (
          <Button
            size="sm"
            className="self-start"
            disabled={busy}
            onPress={() => {
              setBusy(true);
              setError('');
              void join(evening.id)
                .catch((value) => setError(message(value, 'This evening is unavailable.')))
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Join')}</Text>
          </Button>
        )}
        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t(error)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

type NearbyEvening = FunctionReturnType<typeof api.openEvenings.nearby>[number];

/** Community > Events: public evenings in the selected city. */
export function OpenTonight() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const city = useStore((state) => state.city);
  const evenings = useSocialQuery(api.openEvenings.nearby, { city });
  if (evenings.error) return null;
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="text-base font-semibold">
        {t('Open tonight')}
      </Text>
      {evenings.data === undefined ? null : !evenings.data.length ? (
        <View className="gap-2">
          <Text className="text-sm text-muted-foreground">
            {t('No open evenings nearby right now')}
          </Text>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            onPress={() => navigation.open('/tonight')}
          >
            <Text>{t('Start one')}</Text>
          </Button>
        </View>
      ) : (
        evenings.data.map((evening) => <NearbyEveningRow key={evening.id} evening={evening} />)
      )}
    </View>
  );
}

function NearbyEveningRow({ evening }: { evening: NearbyEvening }) {
  const { t, locale } = useTranslation();
  const { backend } = useSocial();
  const join = useJoin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reporting, setReporting] = useState(false);
  const state = evening.request?.state;
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (value) {
      setError(message(value, 'This evening is unavailable.'));
    } finally {
      setBusy(false);
    }
  }
  const time = new Date(evening.openedAt).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <View className="gap-2 border-b border-border py-3">
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-semibold">
            {t('Evening in %{v0}', { v0: CITIES[evening.city]?.localName ?? evening.city })}
          </Text>
          <Text className="text-sm text-muted-foreground">
            {evening.nextStop
              ? t('Next: %{v0} · open since %{v1}', { v0: evening.nextStop.venueName, v1: time })
              : t('Open since %{v0}', { v0: time })}
          </Text>
          <Text className="text-sm text-muted-foreground">
            {t('goingCount', { count: evening.going })}
          </Text>
        </View>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" accessibilityLabel={t('Evening options')}>
              <Icon as={MoreHorizontal} size={22} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem destructive onPress={() => setReporting(true)}>
              <Text>{t('Report evening')}</Text>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </View>
      {state === 'approved' ? (
        <Button
          size="sm"
          className="min-w-36 self-start"
          disabled={busy}
          onPress={() => void run(() => join(evening.id))}
        >
          <Text>{t('Join')}</Text>
        </Button>
      ) : state === 'declined' ? (
        <Text className="text-sm text-muted-foreground">{t('Request not accepted')}</Text>
      ) : evening.full && !state ? (
        <Text className="text-sm text-muted-foreground">{t('This evening is full.')}</Text>
      ) : (
        <Button
          size="sm"
          variant={state === 'pending' ? 'outline' : 'default'}
          className="min-w-36 self-start"
          disabled={busy || state === 'pending' || !backend}
          onPress={() =>
            void run(() => backend!.mutation(api.openEvenings.requestJoin, { id: evening.id }))
          }
        >
          <Text>{t(state === 'pending' ? 'Requested ✓' : 'Ask to join')}</Text>
        </Button>
      )}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
      {reporting ? <ReportEvening id={evening.id} close={() => setReporting(false)} /> : null}
    </View>
  );
}

function ReportEvening({ id, close }: { id: Id<'openEvenings'>; close: () => void }) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const reasons = [
    ['abuse', 'Harassment or abuse'],
    ['hate', 'Hate'],
    ['impersonation', 'Impersonation'],
    ['spam', 'Spam'],
    ['other', 'Something else'],
  ] as const;
  return (
    <PlanOptions title={t('Report evening')} close={close}>
      <View className="gap-2 px-2 pb-2">
        {done ? (
          <Text accessibilityLiveRegion="polite">{t('Report sent. Thank you.')}</Text>
        ) : (
          reasons.map(([reason, label]) => (
            <Button
              key={reason}
              variant="outline"
              disabled={busy || !backend}
              onPress={() => {
                setBusy(true);
                setError('');
                void backend!
                  .mutation(api.openEvenings.report, {
                    operationId: uniqueId(),
                    id,
                    reason,
                    details: '',
                  })
                  .then(() => setDone(true))
                  .catch((value) => setError(message(value, 'Report unavailable.')))
                  .finally(() => setBusy(false));
              }}
            >
              <Text>{t(label)}</Text>
            </Button>
          ))
        )}
        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t(error)}
          </Text>
        ) : null}
      </View>
    </PlanOptions>
  );
}

/** Inbox: the host approves or declines; requesters see the answer. */
export function JoinRequests() {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const inbox = useSocialQuery(api.social.inbox, {});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const requests = inbox.data?.filter((item) => item.kind === 'join-request') ?? [];
  if (!requests.length) return null;
  async function decide(
    requestId: Id<'joinRequests'>,
    approve: boolean,
    block?: { otherId: Id<'people'>; label: string },
  ) {
    if (!backend) return;
    setBusy(requestId);
    setError('');
    try {
      await backend.mutation(api.openEvenings.decide, { requestId, approve });
      // A decline lasts for this evening; a block also keeps later evenings apart.
      if (block)
        await backend.mutation(api.social.setBlock, {
          otherId: block.otherId,
          blocked: true,
          label: block.label.slice(0, 40),
        });
    } catch (value) {
      setError(message(value, 'This request is unavailable.'));
    } finally {
      setBusy('');
    }
  }
  return (
    <View className="gap-3">
      {requests.map((item) => (
        <View key={item.id} className="gap-2 border-b border-border py-3">
          <Text>{t('%{v0} asked to join your evening', { v0: item.displayName })}</Text>
          <Text className="text-sm text-muted-foreground">
            {t('If you approve, they see the group’s names and stops.')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            <Button
              size="sm"
              disabled={Boolean(busy) || !item.joinRequestId}
              onPress={() => void decide(item.joinRequestId!, true)}
            >
              <Text>{t('Approve')}</Text>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={Boolean(busy) || !item.joinRequestId}
              onPress={() => void decide(item.joinRequestId!, false)}
            >
              <Text>{t('Decline')}</Text>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={Boolean(busy) || !item.joinRequestId}
              accessibilityLabel={t('Decline and block %{v0}', { v0: item.displayName })}
              onPress={() =>
                void decide(item.joinRequestId!, false, {
                  otherId: item.actorId,
                  label: item.displayName,
                })
              }
            >
              <Text className="text-destructive">{t('Decline and block')}</Text>
            </Button>
          </View>
        </View>
      ))}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
    </View>
  );
}
