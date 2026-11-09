import { activityTime } from '@/lib/activity-time';
import { useShallow } from 'zustand/react/shallow';
import { uniqueId } from '@/lib/unique-id';
import { useCatalogueData } from '@/lib/catalogue-provider';
import { useState } from 'react';
import { View } from 'react-native';
import { useSocial, useSocialQuery, useSocialPrivacy, useVisitJournal } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { useNow } from '@/lib/use-now';
import { pendingGhostMode } from '@/lib/social-privacy-queue';
import { resolveSocialNight } from '@/lib/social-night';
import { SocialIntent } from './social-intent';
import { SocialEntry } from './social-entry';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { api } from '../../convex/_generated/api';
import type { VisitInput } from '@/lib/social-visit-journal';
import { journalVisits } from '@/lib/social-visit-journal';
import { useStore } from '@/lib/store';
import { useAppNavigation } from '@/lib/use-app-navigation';

export function SocialCheckIn({ venueId }: { venueId: string }) {
  return (
    <View className="mb-4">
      <SocialEntry requireName={false} allowOffline>
        <CheckIn venueId={venueId} />
        <SocialIntent venueId={venueId} />
      </SocialEntry>
    </View>
  );
}
function CheckIn({ venueId }: { venueId: string }) {
  const navigation = useAppNavigation();
  const { backend, privacyBackend } = useSocial(),
    { t, locale } = useTranslation();
  const ghost = useSocialQuery(api.social.ghost, {}),
    now = useNow();
  const privacy = useSocialPrivacy();
  const journal = useVisitJournal();
  const store = useStore(
      useShallow((state) => ({
        groupMemberId: state.groupMemberId,
        notificationGroupId: state.notificationGroupId,
        readonly: state.readonly,
        shared: state.shared,
      })),
    ),
    catalogue = useCatalogueData();
  const group = useSocialQuery(api.social.groupChoice, {
    groupKey: store.notificationGroupId ?? null,
    memberId: store.groupMemberId,
  });
  const friends = useSocialQuery(api.social.friends, {});
  const audience = journal.audiencePreference ?? 'private';
  const [pending, setPending] = useState<VisitInput>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState('');
  const ghosted =
    pendingGhostMode(privacy, now.getTime()) !== 'off' ||
    (ghost.data &&
      ghost.data.mode !== 'off' &&
      (ghost.data.until === null || ghost.data.until > now.getTime()));
  const timeZone = ghost.data?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const activeVisit = journalVisits(journal).find(
    (row) =>
      row.venueId === venueId &&
      row.audience !== 'private' &&
      row.endedAt === null &&
      resolveSocialNight(row.occurredAt, row.timeZone).expiresAt > now.getTime(),
  );
  const selected =
    ghosted ||
    !backend ||
    !ghost.data ||
    !privacy.ready ||
    privacy.pending.length > 0 ||
    (audience === 'group' && !group.data)
      ? 'private'
      : audience;
  const saveButton = (
    <Button
      disabled={
        busy ||
        !journal.ready ||
        Boolean(saved) ||
        (selected === 'friends' && (!backend || !ghost.data))
      }
      onPress={() => {
        const store = privacyBackend?.getVisitJournal();
        if (!store) return;
        if (pending && pending.audience !== selected) {
          setError('Privacy changed. Review this sharing action.');
          return;
        }
        const input = pending || {
          operationId: uniqueId(),
          venueId,
          occurredAt: Date.now(),
          timeZone,
          audience: selected,
          privacyRevision: ghost.data?.privacyRevision ?? 0,
          ...(selected === 'group' && group.data
            ? {
                groupLinkId: group.data.linkId,
                groupEveningRevision: group.data.eveningRevision,
                groupParticipationRevision: group.data.participationRevision,
                groupAudience: group.data.members.map((member) => member.id),
              }
            : {}),
        };
        setPending(input);
        setBusy(true);
        setError('');
        const venueName = catalogue.venues.find((venue) => venue.id === venueId)?.name;
        if (!venueName) {
          setBusy(false);
          setError('This venue is unavailable.');
          return;
        }
        void store
          .save(input, venueName)
          .then(() => {
            setSaved(input.operationId);
            setPending(undefined);
            void store.flush();
          })
          .catch((value) => setError(value.message))
          .finally(() => setBusy(false));
      }}
    >
      <Text>{busy ? t('Saving…') : t('Save visit')}</Text>
    </Button>
  );
  return (
    <Card className="gap-3 p-4">
      <Text className="text-lg font-semibold">{t('Save a visit')}</Text>
      {ghosted ? (
        <Text>{t('Ghost mode on · this visit stays private')}</Text>
      ) : (
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={t('Visit audience')}
          className="flex-row flex-wrap gap-2"
        >
          {(
            [
              'private',
              'friends',
              ...(store.shared && !store.readonly ? ['group' as const] : []),
            ] as const
          ).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={selected === value ? 'secondary' : 'outline'}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected === value }}
              disabled={
                busy ||
                Boolean(pending) ||
                (value !== 'private' && (!backend || !ghost.data || !journal.ready)) ||
                (value === 'group' && !group.data)
              }
              onPress={() => {
                void privacyBackend
                  ?.getVisitJournal()
                  ?.setAudiencePreference(value)
                  .then(() => {
                    setPending(undefined);
                    setSaved('');
                  })
                  .catch((value) => setError(value.message));
              }}
            >
              <Text>
                {value === 'private'
                  ? t('Only me')
                  : value === 'group'
                    ? t('This evening’s group')
                    : t('Friends')}
              </Text>
            </Button>
          ))}
        </View>
      )}
      {selected !== 'private' && (
        <Text>
          {t(
            selected === 'group'
              ? 'This evening’s group can see this check-in until %{v0}'
              : 'Friends can see this check-in until %{v0}',
            {
              v0: activityTime(
                resolveSocialNight(now.getTime(), timeZone).expiresAt,
                now.getTime(),
                locale,
              ),
            },
          )}
        </Text>
      )}
      {error || ghost.error ? (
        <Text accessibilityRole="alert">{t(error || ghost.error)}</Text>
      ) : null}
      {journal.pending.some((op) => op.kind === 'end') ? (
        <Text accessibilityLiveRegion="polite">{t('Waiting for connection to stop sharing.')}</Text>
      ) : null}
      {selected === 'friends' ? (
        <Text>
          {t('Audience: %{v0}', {
            v0:
              friends.data?.map((friend) => friend.displayName).join(', ') ||
              t('No friends selected'),
          })}
        </Text>
      ) : null}
      {journal.error ? <Text accessibilityRole="alert">{t(journal.error)}</Text> : null}
      {selected === 'group' ? (
        <Text>
          {t('Audience: %{v0}', {
            v0: group.data?.members.map((member) => member.name).join(', ') || '',
          })}
        </Text>
      ) : null}
      {selected !== 'private' ? <SocialEntry>{saveButton}</SocialEntry> : saveButton}
      {pending ? (
        <Button
          variant="outline"
          onPress={() => {
            void privacyBackend
              ?.getVisitJournal()
              ?.restrict(pending.operationId, true)
              .then(() => {
                setPending(undefined);
                setError('');
              })
              .catch((value) => setError(value.message));
          }}
        >
          <Text>{t('Cancel pending visit')}</Text>
        </Button>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <Button size="sm" variant="ghost" onPress={() => navigation.open('/social-history')}>
          <Text>{t('Visit history')}</Text>
        </Button>
        <Button
          size="sm"
          variant="outline"
          onPress={() => navigation.open({ pathname: '/ask-friends', params: { venueId } })}
        >
          <Text>{t('Invite friends here')}</Text>
        </Button>
      </View>
      {activeVisit ? (
        <Button
          variant="outline"
          disabled={busy}
          onPress={() => {
            const visits = privacyBackend?.getVisitJournal();
            if (!visits) return;
            setBusy(true);
            void visits
              .end(activeVisit.operationId)
              .then(() => visits.flush())
              .catch((value) => setError(value.message))
              .finally(() => setBusy(false));
          }}
        >
          <Text>{t('Leave this place')}</Text>
        </Button>
      ) : null}
      {saved ? (
        <Text accessibilityLiveRegion="polite">
          {t(
            journal.pending.some((op) => op.kind === 'create' && op.input.operationId === saved)
              ? 'Visit saved on this device · waiting to sync'
              : 'Visit saved',
          )}
        </Text>
      ) : null}
    </Card>
  );
}
