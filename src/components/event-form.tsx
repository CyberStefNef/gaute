import { useState } from 'react';
import { View } from 'react-native';
import { EventSchedule } from './event-schedule';
import { MeetingPlaceInput } from './meeting-place-input';
import { useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { eventCivilInput, eventWhen } from '@/lib/event-time';
import { resolveSocialNight } from '@/lib/social-night';
import { api } from '../../convex/_generated/api';
import type { EventInput } from '../../convex/eventModel';
import type { Id } from '../../convex/_generated/dataModel';
import { Text } from './ui/text';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { MultiSelect } from './ui/multi-select';

export function EventForm({
  initial,
  busy,
  submit,
  submitLabel,
  chooseFriends = false,
  initialInvitee,
  groupAudience,
}: {
  initial?: EventInput;
  busy: boolean;
  submit: (
    input: EventInput,
    invitees: Id<'people'>[],
    ghostExceptionConfirmed: boolean,
    inviteGroup?: boolean,
  ) => Promise<void>;
  submitLabel: string;
  chooseFriends?: boolean;
  initialInvitee?: string;
  groupAudience?: { members: { id: string; name: string }[] };
}) {
  const { t } = useTranslation();
  const friends = useSocialQuery(api.social.friends, {}),
    ghost = useSocialQuery(api.social.ghost, {});
  const [starting] = useState(() =>
    initial
      ? eventCivilInput(initial.when)
      : {
          date: resolveSocialNight(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone)
            .date,
          time: '',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          durationHours: 2,
          occurrence: undefined,
        },
  );
  const [title, setTitle] = useState(initial?.title || ''),
    [place, setPlace] = useState(initial?.place || ''),
    [date, setDate] = useState(starting.date),
    [time, setTime] = useState(starting.time),
    [venueId, setVenueId] = useState(initial?.venueId);
  const timeZone = starting.timeZone;
  const [selected, setSelected] = useState<Id<'people'>[]>(
      initialInvitee ? [initialInvitee as Id<'people'>] : [],
    ),
    [inviteGroup, setInviteGroup] = useState(false),
    [exception, setException] = useState(false),
    [occurrence, setOccurrence] = useState<'earlier' | 'later' | undefined>(starting.occurrence),
    [error, setError] = useState('');
  const ghosted = ghost.data?.mode !== 'off' && ghost.data?.mode !== undefined;
  return (
    <View className="gap-3">
      <Label>{t('What’s the plan?')}</Label>
      <Input
        accessibilityLabel={t('Event title')}
        value={title}
        onChangeText={setTitle}
        maxLength={80}
        placeholder={t('Beer with friends')}
      />
      <EventSchedule
        date={date}
        time={time}
        timeZone={timeZone}
        disabled={busy}
        onChange={(nextDate, nextTime) => {
          setDate(nextDate);
          setTime(nextTime);
          setOccurrence(undefined);
          setError('');
        }}
      />
      {error.includes('clocks repeat') ? (
        <View className="gap-2">
          <Button
            variant={occurrence === 'earlier' ? 'secondary' : 'outline'}
            onPress={() => setOccurrence('earlier')}
          >
            <Text>{t('First occurrence')}</Text>
          </Button>
          <Button
            variant={occurrence === 'later' ? 'secondary' : 'outline'}
            onPress={() => setOccurrence('later')}
          >
            <Text>{t('Second occurrence')}</Text>
          </Button>
        </View>
      ) : null}
      <Label>{t('Meeting place')}</Label>
      <MeetingPlaceInput
        value={place}
        venueId={venueId}
        disabled={busy}
        onChange={(nextPlace, nextVenue) => {
          setPlace(nextPlace);
          setVenueId(nextVenue);
        }}
      />
      {chooseFriends ? (
        <>
          <MultiSelect
            label={t('Invite friends')}
            options={(friends.data ?? []).map((friend) => ({
              value: friend.id,
              label: friend.displayName,
            }))}
            value={selected}
            onChange={(values) => setSelected(values as Id<'people'>[])}
            disabled={busy || inviteGroup}
            loading={friends.data === undefined}
            error={friends.error}
          />
          <View className="gap-2">
            {groupAudience ? (
              <Button
                variant={inviteGroup ? 'secondary' : 'outline'}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: inviteGroup }}
                onPress={() => setInviteGroup(!inviteGroup)}
              >
                <Text>{t('Invite this existing group')}</Text>
              </Button>
            ) : null}
          </View>
          {inviteGroup && groupAudience ? (
            <Text>
              {t('Group recipients: %{v0}', {
                v0: groupAudience.members.map((member) => member.name).join(', '),
              })}
            </Text>
          ) : null}
          {inviteGroup ? <Text>{t('Each member receives their own invitation.')}</Text> : null}
        </>
      ) : null}
      {ghosted ? (
        <Button
          variant={exception ? 'secondary' : 'outline'}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: exception }}
          onPress={() => setException(!exception)}
        >
          <Text>
            {t(
              'Ghost mode is on. Send only this event action to the selected invitees; keep my other activity hidden.',
            )}
          </Text>
        </Button>
      ) : null}
      {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
      <Button
        disabled={busy || !ghost.data || (ghosted && !exception)}
        onPress={() => {
          setError('');
          try {
            const input = {
              title: title.trim() || t('Beer with friends'),
              note: initial?.note || '',
              when: eventWhen(date, time, timeZone, starting.durationHours, occurrence),
              ...(place.trim() ? { place: place.trim() } : {}),
              ...(venueId ? { venueId } : {}),
            };
            void submit(
              input,
              inviteGroup
                ? []
                : selected.filter((id) => friends.data?.some((friend) => friend.id === id)),
              exception,
              inviteGroup,
            ).catch((value) => setError(value.message));
          } catch (value) {
            setError(value instanceof Error ? value.message : 'Choose a valid event date.');
          }
        }}
      >
        <Text>
          {t(
            chooseFriends
              ? selected.length || inviteGroup
                ? 'Send invitation'
                : 'Create plan'
              : submitLabel,
          )}
        </Text>
      </Button>
    </View>
  );
}
