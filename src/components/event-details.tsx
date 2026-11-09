import { useShallow } from 'zustand/react/shallow';
import { copyText } from '@/lib/clipboard';
import { useState } from 'react';
import { View } from 'react-native';
import Bell from 'lucide-react-native/icons/bell';
import Check from 'lucide-react-native/icons/check';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import MapPin from 'lucide-react-native/icons/map-pin';
import UserPlus from 'lucide-react-native/icons/user-plus';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { socialInviteLink } from '@/lib/social-links';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
import { shareLink } from '@/lib/link-actions';
import { planWhenLabel } from '@/lib/event-display';
import { useStore } from '@/lib/store';
import { EventForm } from './event-form';
import { EventPlaceSuggestions } from './event-place-suggestions';
import { PlanOptions } from './plan-options';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { MultiSelect } from './ui/multi-select';
import { Icon } from './ui/icon';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { useAppNavigation } from '@/lib/use-app-navigation';

type Panel =
  | 'friends'
  | 'options'
  | 'reminder'
  | 'link'
  | 'cancel'
  | 'leave'
  | 'group-invites'
  | 'person'
  | 'reply';
export function EventDetails({ id }: { id: Id<'privateEvents'> }) {
  const navigation = useAppNavigation();
  const store = useStore(
    useShallow((state) => ({
      currentGroupProof: state.currentGroupProof,
      groupMembers: state.groupMembers,
      openNotificationGroup: state.openNotificationGroup,
      readonly: state.readonly,
      shared: state.shared,
    })),
  );
  const { backend, state: session } = useSocial();
  const { t, locale } = useTranslation();
  const event = useSocialQuery(api.events.read, { id });
  const ghost = useSocialQuery(api.social.ghost, {});
  const friends = useSocialQuery(api.social.friends, {});
  const [selected, setSelected] = useState<Id<'people'>[]>([]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [person, setPerson] = useState<{ personId: Id<'people'>; displayName?: string }>();
  const [openedAt] = useState(Date.now);
  const [deviceZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [exceptionChoice, setExceptionChoice] = useState<{
    revision: string;
    value: boolean;
  } | null>(null);
  const [sharingChoice, setSharingChoice] = useState<{ revision: string; value: boolean } | null>(
    null,
  );
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [invite, setInvite] = useState<{
    inviteId: Id<'eventInvites'>;
    token: string;
    expiresAt: number;
  }>();
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      setExceptionChoice(null);
      setPanel(undefined);
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Action unavailable.');
    } finally {
      setBusy(false);
    }
  }
  if (event.error)
    return (
      <Text accessibilityRole="alert">
        {t('Event unavailable. You may no longer have access.')}
      </Text>
    );
  if (!event.data) return <Text>{t('Loading…')}</Text>;
  const data = event.data;
  if (data.restricted)
    return (
      <View className="gap-3">
        <Text>
          {t('Event sharing is temporarily paused. You can still leave or cancel your own plan.')}
        </Text>
        {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
        <Button
          variant="outline"
          disabled={busy}
          onPress={() =>
            void run(() =>
              data.organizer
                ? backend!.mutation(api.events.cancel, { id, expectedRevision: data.revision })
                : backend!.mutation(api.events.leave, { id }),
            )
          }
        >
          <Text>{t(data.organizer ? 'Cancel plan' : 'Leave plan')}</Text>
        </Button>
      </View>
    );
  const { scheduleRevision, audienceRevision } = data;
  const active = !['cancelled', 'past'].includes(data.state);
  const ghosted = Boolean(ghost.data && ghost.data.mode !== 'off');
  const consentRevision = `${data.scheduleRevision}:${data.audienceRevision}`;
  // Persisted response consent belongs only to the server's current audience.
  const shareResponse =
    sharingChoice?.revision === consentRevision ? sharingChoice.value : data.sharingResponse;
  const exception = exceptionChoice?.revision === consentRevision && exceptionChoice.value;
  const mayShare = !busy && Boolean(ghost.data) && (!ghosted || Boolean(exception));
  const initial = {
    title: data.title,
    note: data.note,
    when: data.when,
    ...(data.place ? { place: data.place } : {}),
    ...(data.venueId ? { venueId: data.venueId } : {}),
  };
  const me = session?.status === 'active' ? session.personId : undefined;
  const people = data.audience.filter((member) => member.personId !== me);
  const audienceNames = data.audience
    .map((member) => member.displayName || t('Friend'))
    .join(' · ');
  function ghostApproval() {
    return ghosted ? (
      <View className="flex-row items-center gap-1">
        <Checkbox
          checked={Boolean(exception)}
          accessibilityLabel={t('Share only this plan action while Ghost mode is on')}
          onCheckedChange={(value) => setExceptionChoice({ revision: consentRevision, value })}
        />
        <Text className="min-w-0 flex-1 text-sm">
          {t('Share only this plan action while Ghost mode is on')}
        </Text>
      </View>
    ) : null;
  }
  async function shareInviteLink() {
    const value = await backend!.mutation(api.events.createInvite, {
      id,
      ghostExceptionConfirmed: Boolean(exception),
    });
    setInvite(value);
    const url = socialInviteLink('event', value.inviteId, value.token, SHARED_BASE_URL);
    try {
      if (!(await shareLink(url, t('Join my Gaute event')))) {
        await copyText(url);
        setNotice('Invite link copied');
      }
    } catch (value) {
      if (!(value instanceof Error && value.name === 'AbortError')) throw value;
    }
  }
  function replyControls() {
    return (
      <View className="gap-2">
        <Text className="font-semibold">{t('Are you coming?')}</Text>
        {data.needsReconfirmation ? (
          <Text accessibilityRole="alert">
            {t('The date or time changed. Please reconfirm your response.')}
          </Text>
        ) : null}
        {ghostApproval()}
        <View className="flex-row flex-wrap gap-2">
          {(['in', 'maybe', 'out'] as const).map((response) => (
            <Button
              key={response}
              size="sm"
              accessibilityState={{
                selected: data.ownResponse === response && !data.needsReconfirmation,
              }}
              variant={
                data.ownResponse === response && !data.needsReconfirmation ? 'secondary' : 'outline'
              }
              disabled={!mayShare}
              onPress={() =>
                void run(() =>
                  backend!.mutation(api.events.respond, {
                    id,
                    response,
                    expectedScheduleRevision: scheduleRevision,
                    expectedAudienceRevision: audienceRevision,
                    shareResponse,
                    ghostExceptionConfirmed: Boolean(exception),
                  }),
                )
              }
            >
              <Text>
                {t(response === 'in' ? "I'm in" : response === 'maybe' ? 'Maybe' : "Can't make it")}
              </Text>
            </Button>
          ))}
        </View>
        <View className="flex-row items-center gap-1">
          <Checkbox
            checked={shareResponse}
            accessibilityLabel={t('Let invitees see my reply')}
            onCheckedChange={(value) => setSharingChoice({ revision: consentRevision, value })}
          />
          <Text className="min-w-0 flex-1 text-sm">{t('Let invitees see my reply')}</Text>
        </View>
        {shareResponse ? (
          <Text className="text-muted-foreground text-sm">
            {t('To: %{v0}', { v0: audienceNames })}
          </Text>
        ) : null}
      </View>
    );
  }
  if (editing)
    return (
      <View className="gap-4">
        <View className="flex-row items-center justify-between">
          <Text className="text-lg font-semibold">{t('Edit plan')}</Text>
          <Button variant="ghost" size="sm" disabled={busy} onPress={() => setEditing(false)}>
            <Text>{t('Cancel')}</Text>
          </Button>
        </View>
        <EventForm
          key={data.revision}
          initial={initial}
          busy={busy}
          submitLabel="Save changes"
          submit={async (input, _invitees, ghostExceptionConfirmed) => {
            setBusy(true);
            try {
              await backend!.mutation(api.events.edit, {
                ...input,
                id,
                expectedRevision: data.revision,
                state: data.state === 'confirmed' ? 'confirmed' : 'tentative',
                ghostExceptionConfirmed,
              });
              setEditing(false);
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>
    );
  return (
    <View className="gap-5">
      <View className="gap-2">
        <View className="flex-row items-center gap-2">
          <Text className="min-w-0 flex-1 text-2xl font-bold">{data.title}</Text>
          {active || !data.organizer || invite ? (
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('Plan options')}
              onPress={() => setPanel('options')}
            >
              <Icon as={Ellipsis} size={22} />
            </Button>
          ) : null}
        </View>
        <Text className="text-muted-foreground">
          {planWhenLabel(data.when, locale, openedAt, deviceZone, t)}
        </Text>
        <View className="flex-row items-center gap-2">
          <Icon as={MapPin} size={18} className="text-muted-foreground" />
          <Text className="min-w-0 flex-1">{data.place || t('Place undecided')}</Text>
        </View>
        {!data.organizer && data.organizerName ? (
          <Text className="text-muted-foreground text-sm">
            {t('Hosted by %{v0}', { v0: data.organizerName })}
          </Text>
        ) : null}
        {data.state === 'confirmed' ? (
          <View className="flex-row items-center gap-1">
            <Icon as={Check} size={16} />
            <Text className="text-sm">{t('Confirmed')}</Text>
          </View>
        ) : null}
        {!active ? (
          <Text>{t(data.state === 'cancelled' ? 'Plan cancelled' : 'Finished')}</Text>
        ) : null}
      </View>
      {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
      {ghost.error ? (
        <View className="gap-1">
          <Text accessibilityRole="alert">{t('Privacy settings unavailable.')}</Text>
          <Button
            variant="link"
            size="sm"
            className="self-start"
            onPress={() => navigation.open('/settings')}
          >
            <Text>{t('Privacy settings')}</Text>
          </Button>
        </View>
      ) : null}
      {notice ? <Text accessibilityLiveRegion="polite">{t(notice)}</Text> : null}
      {data.organizer && active ? (
        <View className="gap-2">
          {ghostApproval()}
          <View className="flex-row flex-wrap gap-2">
            <Button
              className="min-w-36 flex-1"
              disabled={!mayShare}
              onPress={() => {
                setSelected([]);
                setPanel('friends');
              }}
            >
              <Icon as={UserPlus} size={18} />
              <Text>{t('Invite friends')}</Text>
            </Button>
            {data.state === 'tentative' ? (
              <Button
                className="min-w-36 flex-1"
                variant="outline"
                disabled={!mayShare}
                onPress={() =>
                  void run(() =>
                    backend!.mutation(api.events.edit, {
                      ...initial,
                      id,
                      expectedRevision: data.revision,
                      state: 'confirmed',
                      ghostExceptionConfirmed: Boolean(exception),
                    }),
                  )
                }
              >
                <Text>{t('Confirm plan')}</Text>
              </Button>
            ) : null}
          </View>
        </View>
      ) : null}
      {!data.organizer && active ? replyControls() : null}
      {people.length ? (
        <View className="gap-2">
          <Text className="font-semibold">{t(data.organizer ? 'Invited' : 'People')}</Text>
          {people.map((member) => {
            const response = data.responses.find((row) => row.personId === member.personId);
            const status = !response
              ? ''
              : response.needsReconfirmation
                ? 'Needs reconfirmation'
                : response.response === 'in'
                  ? 'Going'
                  : response.response === 'maybe'
                    ? 'Maybe'
                    : response.response === 'out'
                      ? 'Not going'
                      : 'No reply yet';
            return (
              <View key={member.personId} className="min-h-11 flex-row items-center gap-2">
                <Text className="min-w-0 flex-1">{member.displayName}</Text>
                {status ? <Text className="text-muted-foreground text-sm">{t(status)}</Text> : null}
                {data.organizer && active ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    accessibilityLabel={t('Options for %{v0}', {
                      v0: member.displayName || t('Friend'),
                    })}
                    onPress={() => {
                      setPerson(member);
                      setPanel('person');
                    }}
                  >
                    <Icon as={Ellipsis} size={18} />
                  </Button>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
      {active &&
      people.length > 0 &&
      (data.canSuggestPlace || data.placeSuggestions.length || data.ownPlaceSuggestion) ? (
        <EventPlaceSuggestions
          key={`${data.suggestionRevision}:${data.scheduleRevision}:${data.audienceRevision}`}
          id={id}
          scheduleRevision={data.scheduleRevision}
          audienceRevision={data.audienceRevision}
          suggestionRevision={data.suggestionRevision}
          own={data.ownPlaceSuggestion}
          audienceNames={audienceNames}
          suggestions={data.placeSuggestions}
          canSuggest={data.canSuggestPlace}
          privacyReady={Boolean(ghost.data)}
          organizer={data.organizer}
          initial={initial}
          eventRevision={data.revision}
          state={data.state === 'confirmed' ? 'confirmed' : 'tentative'}
          ghosted={ghosted}
        />
      ) : null}
      {active && data.eveningKey ? (
        <Button
          variant="outline"
          disabled={busy}
          onPress={() =>
            void run(async () => {
              await store.openNotificationGroup(data.eveningKey!);
              navigation.open('/tonight');
            })
          }
        >
          <Text>{t('Open shared evening')}</Text>
        </Button>
      ) : null}
      {panel ? (
        <PlanOptions
          title={t(
            panel === 'friends'
              ? 'Invite friends'
              : panel === 'reply'
                ? 'My reply'
                : panel === 'reminder'
                  ? 'Reminder'
                  : panel === 'cancel'
                    ? 'Cancel this plan?'
                    : panel === 'leave'
                      ? 'Leave this plan?'
                      : panel === 'link'
                        ? 'Use tonight’s group?'
                        : panel === 'group-invites'
                          ? 'Withdraw unused group invites?'
                          : panel === 'person'
                            ? person?.displayName || 'Friend'
                            : 'Plan options',
          )}
          close={() => {
            if (!busy) {
              setPanel(undefined);
              setError('');
            }
          }}
        >
          {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
          {panel === 'friends' ? (
            <>
              <MultiSelect
                label={t('Choose friends')}
                options={(friends.data ?? [])
                  .filter(
                    (friend) => !data.audience.some((member) => member.personId === friend.id),
                  )
                  .map((friend) => ({ value: friend.id, label: friend.displayName }))}
                value={selected}
                onChange={(values) => setSelected(values as Id<'people'>[])}
                disabled={busy}
                loading={friends.data === undefined}
                error={friends.error}
              />
              {ghostApproval()}
              <Button
                disabled={!mayShare || !selected.length || !friends.data || Boolean(friends.error)}
                onPress={() =>
                  void run(async () => {
                    await backend!.mutation(api.events.addMembers, {
                      id,
                      invitees: selected.filter(
                        (personId) =>
                          friends.data?.some((friend) => friend.id === personId) &&
                          !data.audience.some((member) => member.personId === personId),
                      ),
                      ghostExceptionConfirmed: Boolean(exception),
                    });
                    setSelected([]);
                    setNotice('Invitations sent');
                  })
                }
              >
                <Text>{t('Send invitation')}</Text>
              </Button>
              <Button
                variant="outline"
                disabled={!mayShare}
                onPress={() => void run(shareInviteLink)}
              >
                <Text>{t('Share invite link')}</Text>
              </Button>
            </>
          ) : null}
          {panel === 'options' ? (
            <>
              {data.organizer && active ? (
                <Button variant="ghost" className="justify-start" onPress={() => setPanel('reply')}>
                  <Text>{t(data.needsReconfirmation ? 'Reconfirm my reply' : 'My reply')}</Text>
                </Button>
              ) : null}

              {data.organizer && active ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  onPress={() => {
                    setPanel(undefined);
                    setEditing(true);
                  }}
                >
                  <Text>{t('Edit plan')}</Text>
                </Button>
              ) : null}
              {active && data.when.kind === 'time' ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  onPress={() => setPanel('reminder')}
                >
                  <Icon as={Bell} size={18} />
                  <Text>{t('Reminder')}</Text>
                </Button>
              ) : null}
              {data.organizer && data.state === 'confirmed' && !data.eveningLinked ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  onPress={() => {
                    if (store.shared && !store.readonly) setPanel('link');
                    else {
                      setPanel(undefined);
                      navigation.open('/tonight');
                    }
                  }}
                >
                  <Text>{t('Use tonight’s group')}</Text>
                </Button>
              ) : null}
              {data.organizer && active ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  onPress={() => setPanel('group-invites')}
                >
                  <Text>{t('Withdraw unused group invites')}</Text>
                </Button>
              ) : null}
              {data.organizer && invite ? (
                <>
                  <Button
                    variant="ghost"
                    className="justify-start"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        const url = socialInviteLink(
                          'event',
                          invite.inviteId,
                          invite.token,
                          SHARED_BASE_URL,
                        );
                        if (!(await shareLink(url, t('Join my Gaute event')))) {
                          await copyText(url);
                          setNotice('Invite link copied');
                        }
                      })
                    }
                  >
                    <Text>{t('Share invitation')}</Text>
                  </Button>
                  <Button
                    variant="ghost"
                    className="justify-start"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        await copyText(
                          socialInviteLink('event', invite.inviteId, invite.token, SHARED_BASE_URL),
                        );
                        setNotice('Invite link copied');
                      })
                    }
                  >
                    <Text>{t('Copy invite link')}</Text>
                  </Button>
                </>
              ) : null}
              {data.organizer && invite ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      await backend!.mutation(api.events.revokeInvite, {
                        inviteId: invite.inviteId,
                      });
                      setInvite(undefined);
                    })
                  }
                >
                  <Text>{t('Revoke last invite link')}</Text>
                </Button>
              ) : null}
              {!data.organizer && active && data.ownResponse !== 'none' ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  disabled={busy}
                  onPress={() =>
                    void run(() =>
                      backend!.mutation(api.events.respond, {
                        id,
                        response: 'none',
                        shareResponse: false,
                        ghostExceptionConfirmed: false,
                        expectedScheduleRevision: scheduleRevision,
                        expectedAudienceRevision: audienceRevision,
                      }),
                    )
                  }
                >
                  <Text>{t('Clear my reply')}</Text>
                </Button>
              ) : null}
              {!data.organizer ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  onPress={() => {
                    setPanel(undefined);
                    navigation.open({ pathname: '/social-safety', params: { eventId: id } });
                  }}
                >
                  <Text>{t('Report a concern')}</Text>
                </Button>
              ) : null}
              {data.organizer && active ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  disabled={busy}
                  onPress={() => setPanel('cancel')}
                >
                  <Text className="text-destructive">{t('Cancel plan')}</Text>
                </Button>
              ) : null}
              {!data.organizer ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  disabled={busy}
                  onPress={() => setPanel('leave')}
                >
                  <Text className="text-destructive">{t('Leave plan')}</Text>
                </Button>
              ) : null}
            </>
          ) : null}
          {panel === 'reply' ? (
            <>
              {replyControls()}
              {data.ownResponse !== 'none' ? (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onPress={() =>
                    void run(() =>
                      backend!.mutation(api.events.respond, {
                        id,
                        response: 'none',
                        shareResponse: false,
                        ghostExceptionConfirmed: false,
                        expectedScheduleRevision: scheduleRevision,
                        expectedAudienceRevision: audienceRevision,
                      }),
                    )
                  }
                >
                  <Text>{t('Clear my reply')}</Text>
                </Button>
              ) : null}
            </>
          ) : null}
          {panel === 'reminder' ? (
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t('Reminder')}
              className="gap-1"
            >
              {[0, 10, 30, 60, 120].map((minutes) => (
                <Button
                  key={minutes}
                  variant={data.reminderMinutes === minutes ? 'secondary' : 'ghost'}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: data.reminderMinutes === minutes }}
                  disabled={busy}
                  onPress={() =>
                    void run(() => backend!.mutation(api.events.setReminder, { id, minutes }))
                  }
                >
                  <Text>{minutes === 0 ? t('Off') : t('%{v0} min before', { v0: minutes })}</Text>
                </Button>
              ))}
            </View>
          ) : null}
          {panel === 'link' ? (
            <>
              <Text>{store.groupMembers.map((member) => member.name).join(' · ')}</Text>
              <Text className="text-sm">
                {t('Event participants still need a group invitation.')}
              </Text>
              {ghostApproval()}
              <Button
                disabled={!mayShare}
                onPress={() =>
                  void run(() =>
                    backend!.mutation(api.events.linkEvening, {
                      id,
                      ...store.currentGroupProof(),
                      expectedRevision: data.revision,
                      expectedAudience: store.groupMembers.map((member) => member.id),
                    }),
                  )
                }
              >
                <Text>{t('Use this group')}</Text>
              </Button>
            </>
          ) : null}
          {panel === 'group-invites' ? (
            <>
              <Text>{t('People who already joined keep their invitation.')}</Text>
              <Button
                variant="outline"
                disabled={busy}
                onPress={() =>
                  void run(() => backend!.mutation(api.events.revokeGroupInvitations, { id }))
                }
              >
                <Text>{t('Withdraw invites')}</Text>
              </Button>
            </>
          ) : null}
          {panel === 'cancel' || panel === 'leave' ? (
            <>
              <Text>
                {t(
                  panel === 'cancel'
                    ? 'Everyone invited will see that the plan is cancelled.'
                    : 'You will leave the plan and stop receiving its updates.',
                )}
              </Text>
              <Button
                variant="destructive"
                disabled={busy}
                onPress={() =>
                  void run(async () => {
                    if (panel === 'cancel')
                      await backend!.mutation(api.events.cancel, {
                        id,
                        expectedRevision: data.revision,
                      });
                    else {
                      await backend!.mutation(api.events.leave, { id });
                      navigation.open('/tonight', 'replace');
                    }
                  })
                }
              >
                <Text>{t(panel === 'cancel' ? 'Cancel plan' : 'Leave plan')}</Text>
              </Button>
            </>
          ) : null}
          {panel === 'person' && person ? (
            <>
              {data.organizer && active ? (
                <Button
                  variant="ghost"
                  className="justify-start"
                  disabled={busy}
                  onPress={() =>
                    void run(() =>
                      backend!.mutation(api.events.removeMember, { id, personId: person.personId }),
                    )
                  }
                >
                  <Text className="text-destructive">{t('Remove invitation')}</Text>
                </Button>
              ) : null}
            </>
          ) : null}
        </PlanOptions>
      ) : null}
    </View>
  );
}
