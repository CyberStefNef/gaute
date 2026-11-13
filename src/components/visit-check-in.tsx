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
import { SocialEntry } from './social-entry';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { PlanOptions } from './plan-options';
import { api } from '../../convex/_generated/api';
import type { VisitInput } from '@/lib/social-visit-journal';
import { journalVisits } from '@/lib/social-visit-journal';
import { useStore } from '@/lib/store';
import { toast } from './ui/sonner';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import { useAppTheme } from '@/lib/appearance';

/** Tonight's open check-ins. A group night ignores private ones. */
export function useActiveVisits() {
  const journal = useVisitJournal(),
    now = useNow(),
    shared = useStore((state) => state.shared);
  return journalVisits(journal).filter(
    (row) =>
      (!shared || row.audience !== 'private') &&
      row.endedAt === null &&
      resolveSocialNight(row.occurredAt, row.timeZone).expiresAt > now.getTime(),
  );
}

export function useActiveVisit(venueId: string) {
  return useActiveVisits().find((row) => row.venueId === venueId);
}

/**
 * `primary` is the arrival action before you are there; `status` is the quiet
 * check-in line on the stop you are at.
 */
export function VisitCheckIn({
  venueId,
  primary = false,
  status = false,
}: {
  venueId: string;
  primary?: boolean;
  status?: boolean;
}) {
  const { backend, privacyBackend } = useSocial(),
    { t, locale } = useTranslation(),
    { colors } = useAppTheme();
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
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<VisitInput>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const ghosted =
    pendingGhostMode(privacy, now.getTime()) !== 'off' ||
    (ghost.data &&
      ghost.data.mode !== 'off' &&
      (ghost.data.until === null || ghost.data.until > now.getTime()));
  const timeZone = ghost.data?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const activeVisit = useActiveVisit(venueId);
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
      className="min-w-0 flex-1"
      disabled={busy || !journal.ready || (selected === 'friends' && (!backend || !ghost.data))}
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
            setPending(undefined);
            setEditing(false);
            toast(t('Checked in'));
            void store.flush();
          })
          .catch((value) => setError(value.message))
          .finally(() => setBusy(false));
      }}
    >
      <Text>{busy ? t('Saving…') : t('Check in')}</Text>
    </Button>
  );
  return (
    <View className={status ? 'items-start gap-1' : 'min-w-0 flex-1 gap-1'}>
      <Button
        variant={status ? 'ghost' : primary && !activeVisit ? 'default' : 'outline'}
        size="sm"
        className={status ? '-ml-2 px-2' : undefined}
        accessibilityLabel={status && activeVisit ? t('Your check-in') : undefined}
        onPress={() => {
          setError('');
          setEditing(true);
        }}
      >
        {status && activeVisit ? <CircleCheck size={16} color={colors.primary} /> : null}
        <Text className={status ? 'text-primary' : undefined}>
          {t(activeVisit ? 'Checked in' : 'Check in')}
        </Text>
      </Button>
      {activeVisit?.pending ? (
        <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
          {t('Check-in saved on this device · waiting to sync')}
        </Text>
      ) : null}
      {activeVisit && journal.error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(journal.error)}
        </Text>
      ) : null}
      {editing ? (
        <PlanOptions
          title={t(activeVisit ? 'Your check-in' : 'Check in')}
          close={() => setEditing(false)}
        >
          <SocialEntry requireName={false} allowOffline>
            <View className="gap-3 px-2 pb-2">
              {activeVisit ? (
                <>
                  <Text>
                    {t(
                      activeVisit.review
                        ? 'Review this check-in in visit history before sharing.'
                        : activeVisit.pending && activeVisit.audience !== 'private'
                          ? 'Waiting for connection to share this check-in.'
                          : activeVisit.audience === 'private'
                            ? 'Only you can see this check-in.'
                            : activeVisit.audience === 'group'
                              ? 'This check-in is shared with your group.'
                              : 'This check-in is shared with friends.',
                    )}
                  </Text>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onPress={() => {
                      const visits = privacyBackend?.getVisitJournal();
                      if (!visits) return;
                      setBusy(true);
                      setError('');
                      void visits
                        .end(activeVisit.operationId)
                        .then(() => {
                          setEditing(false);
                          toast(t('Check-in ended'));
                          void visits.flush();
                        })
                        .catch((value) => setError(value.message))
                        .finally(() => setBusy(false));
                    }}
                  >
                    <Text>{t('End check-in')}</Text>
                  </Button>
                </>
              ) : (
                <>
                  {ghosted ? (
                    <Text>{t('Ghost mode on · this check-in stays private')}</Text>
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
                  {selected === 'friends' ? (
                    <Text>
                      {t('Audience: %{v0}', {
                        v0:
                          friends.data?.map((friend) => friend.displayName).join(', ') ||
                          t('No friends selected'),
                      })}
                    </Text>
                  ) : null}
                  {selected === 'group' ? (
                    <Text>
                      {t('Audience: %{v0}', {
                        v0: group.data?.members.map((member) => member.name).join(', ') || '',
                      })}
                    </Text>
                  ) : null}
                  <View className="flex-row items-center gap-2">
                    <Button variant="outline" onPress={() => setEditing(false)}>
                      <Text>{t('Cancel')}</Text>
                    </Button>
                    {selected !== 'private' ? (
                      <View className="min-w-0 flex-1">
                        <SocialEntry>{saveButton}</SocialEntry>
                      </View>
                    ) : (
                      saveButton
                    )}
                  </View>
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
                      <Text>{t('Cancel pending check-in')}</Text>
                    </Button>
                  ) : null}
                </>
              )}
              {error || ghost.error ? (
                <Text accessibilityRole="alert">{t(error || ghost.error)}</Text>
              ) : null}
              {journal.pending.some((op) => op.kind === 'end') ? (
                <Text accessibilityLiveRegion="polite">
                  {t('Waiting for connection to stop sharing.')}
                </Text>
              ) : null}
              {journal.error ? <Text accessibilityRole="alert">{t(journal.error)}</Text> : null}
            </View>
          </SocialEntry>
        </PlanOptions>
      ) : null}
    </View>
  );
}
