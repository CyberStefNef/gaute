import { useState } from 'react';
import { View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { parseInvite } from '@/lib/shared-protocol';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { SocialEntry } from './social-entry';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Checkbox } from './ui/checkbox';
import { MenuListItem } from './ui/menu-list';
import { MultiSelect } from './ui/multi-select';

export function InviteGroupFriends({ invite }: { invite: string }) {
  const { backend } = useSocial();
  const { t } = useTranslation();
  const currentGroupProof = useStore((state) => state.currentGroupProof);
  const friends = useSocialQuery(api.social.friends, {});
  const ghost = useSocialQuery(api.social.ghost, {});
  const [selected, setSelected] = useState<Id<'people'>[]>([]);
  const [exception, setException] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const ghosted = ghost.data?.mode !== 'off';
  return (
    <SocialEntry>
      <View className="gap-3">
        <MultiSelect
          label={t('Invite friends')}
          options={(friends.data ?? []).map((friend) => ({
            value: friend.id,
            label: friend.displayName,
          }))}
          value={selected}
          onChange={(values) => {
            setSelected(values as Id<'people'>[]);
            setSent(false);
          }}
          disabled={busy}
          loading={friends.data === undefined}
          error={friends.error}
        />
        <Text className="text-sm text-muted-foreground">
          {t('Invitations expire at the end of tonight.')}
        </Text>
        {ghosted && ghost.data ? (
          <View className="flex-row items-center gap-2">
            <Checkbox
              checked={exception}
              onCheckedChange={setException}
              accessibilityLabel={t('Send only these invitations while Ghost mode is on')}
            />
            <Text className="min-w-0 flex-1 text-sm">
              {t('Send only these invitations while Ghost mode is on')}
            </Text>
          </View>
        ) : null}
        <Button
          disabled={
            busy ||
            !backend ||
            !selected.length ||
            !friends.data ||
            Boolean(friends.error) ||
            !ghost.data ||
            (ghosted && !exception)
          }
          onPress={() => {
            if (!backend) return;
            setBusy(true);
            setError('');
            setSent(false);
            void Promise.resolve()
              .then(() => {
                const proof = currentGroupProof();
                if (parseInvite(invite).token !== proof.token)
                  throw Error('Active plan changed. Open the invite again.');
                return backend.mutation(api.groupPrivacy.inviteFriends, {
                  ...proof,
                  invitees: selected,
                  ghostExceptionConfirmed: exception,
                  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                });
              })
              .then(() => {
                setSelected([]);
                setException(false);
                setSent(true);
              })
              .catch((value) =>
                setError(value instanceof Error ? value.message : 'Action unavailable.'),
              )
              .finally(() => setBusy(false));
          }}
        >
          <Text>{t(busy ? 'Sending…' : 'Send invitation')}</Text>
        </Button>
        {sent ? <Text accessibilityLiveRegion="polite">{t('Invitations sent')}</Text> : null}
        {error || ghost.error ? (
          <Text accessibilityRole="alert">{t(error || ghost.error)}</Text>
        ) : null}
      </View>
    </SocialEntry>
  );
}

export function GroupFriendInvitations() {
  const { backend, busy: socialBusy, transition } = useSocial();
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const inbox = useSocialQuery(api.social.inbox, {});
  const me = useSocialQuery(api.people.me, {});
  const store = useStore(
    useShallow((state) => ({
      ready: state.ready,
      pendingChanges: state.pendingChanges,
      joinShared: state.joinShared,
    })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invitations = inbox.data?.filter((item) => item.groupInvitation);
  if (!invitations?.length) return null;
  return (
    <View className="gap-3">
      {invitations.map((item) => (
        <View key={item.id} className="gap-2 border-b border-border py-3">
          <Text>{t('Invitation to tonight’s group from %{v0}', { v0: item.displayName })}</Text>
          <Text className="text-sm text-muted-foreground">
            {t('Invitations expire at the end of tonight.')}
          </Text>
          {store.pendingChanges ? (
            <Text>{t('Sync your pending changes before joining another group.')}</Text>
          ) : null}
          <Button
            disabled={
              busy ||
              socialBusy ||
              Boolean(transition) ||
              !backend ||
              !store.ready ||
              Boolean(store.pendingChanges) ||
              !me.data
            }
            onPress={() => {
              if (!backend || !me.data) return;
              if (!me.data.displayName.trim()) {
                navigation.open('/account');
                return;
              }
              setBusy(true);
              setError('');
              void backend
                .mutation(api.groupPrivacy.openFriendInvitation, { id: item.id, confirm: true })
                .then((value) => store.joinShared(value.token, me.data!.displayName))
                .then(() => navigation.open('/tonight'))
                .catch((value) =>
                  setError(value instanceof Error ? value.message : 'Invite unavailable.'),
                )
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Join group')}</Text>
          </Button>
          <Button
            variant="ghost"
            disabled={busy || !backend}
            onPress={() => {
              if (!backend) return;
              setBusy(true);
              setError('');
              void backend
                .mutation(api.groupPrivacy.declineFriendInvitation, { id: item.id })
                .catch((value) =>
                  setError(value instanceof Error ? value.message : 'Action unavailable.'),
                )
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Decline invitation')}</Text>
          </Button>
        </View>
      ))}
      {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
    </View>
  );
}

/**
 * Other tabs only point at waiting invitations; Join and Decline live in the Inbox,
 * the one place invitations are answered.
 */
export function PendingInvitationsNotice() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const inbox = useSocialQuery(api.social.inbox, {});
  const count = inbox.data?.filter((item) => item.groupInvitation).length ?? 0;
  if (!count) return null;
  return (
    <MenuListItem
      divider
      unread
      title={t('invitationsWaiting', { count })}
      description={t('Open the Inbox to join or decline.')}
      onPress={() => navigation.open('/social-inbox')}
    />
  );
}
