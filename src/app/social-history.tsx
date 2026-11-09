import { uniqueId } from '@/lib/unique-id';
import { useVisibleVenues } from '@/lib/use-venue-catalogue';
import { eventCivilInput, eventWhen } from '@/lib/event-time';
import { Input } from '@/components/ui/input';
import type { CachedVisit } from '@/lib/social-visit-journal';
import type { Id } from '../../convex/_generated/dataModel';
import { useState } from 'react';
import { View } from 'react-native';
import { useSocial, useSocialQuery, useVisitJournal } from '@/lib/social-context';
import { EmptyState, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EventSchedule } from '@/components/event-schedule';
import { PlanOptions } from '@/components/plan-options';
import { Icon } from '@/components/ui/icon';
import HistoryIcon from 'lucide-react-native/icons/rotate-ccw-clock';
import MoreHorizontal from 'lucide-react-native/icons/ellipsis';
import { journalVisits } from '@/lib/social-visit-journal';
import { useTranslation } from '@/lib/language';
import { api } from '../../convex/_generated/api';
import { useAppNavigation } from '@/lib/use-app-navigation';

// A history reads by day and time; seconds only add noise.
const visitTime = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
} as const;

export default function SocialHistory() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('Visit history')} />
      <ScreenScroll>
        <SocialEntry requireName={false} allowOffline>
          <History />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function History() {
  const navigation = useAppNavigation();
  const { backend, privacyBackend } = useSocial(),
    { t, locale } = useTranslation();
  const [options, setOptions] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null),
    [error, setError] = useState(''),
    [editing, setEditing] = useState<string | null>(null);
  const journal = useVisitJournal();
  const [visible, setVisible] = useState(30);
  const history = useSocialQuery(api.social.history, { paginationOpts: { numItems: 30, cursor } });
  const rows = journalVisits(
    cursor && backend && history.data ? { ...journal, entries: history.data.page } : journal,
  ).slice(0, visible);
  function restrict(operationId: string, remove: boolean) {
    const store = privacyBackend?.getVisitJournal();
    if (!store) return;
    void store
      .restrict(operationId, remove)
      .then(() => store.flush())
      .catch((value) => setError(value.message));
  }
  return (
    <>
      {journal.error ? <Text accessibilityRole="alert">{t(journal.error)}</Text> : null}
      {journal.pending.length || journal.error ? (
        <Button
          size="sm"
          className="self-start"
          variant="ghost"
          disabled={journal.syncing}
          onPress={() => void privacyBackend?.getVisitJournal()?.flush()}
        >
          <Text>{t('Sync visit history')}</Text>
        </Button>
      ) : null}
      {error || history.error ? (
        <Text accessibilityRole="alert">{t(error || history.error)}</Text>
      ) : null}
      {journal.ready && rows.length === 0 ? (
        <EmptyState
          title={t('No visits yet')}
          description={t('Check in at a bar to keep a private record of where you have been.')}
          icon={<Icon as={HistoryIcon} size={24} className="text-primary" />}
        >
          <Button onPress={() => navigation.open('/explore')}>
            <Text>{t('Find a bar')}</Text>
          </Button>
        </EmptyState>
      ) : null}
      {rows.map((visit) => (
        <View key={visit.operationId} className="gap-2 border-b border-border py-3">
          <View className="flex-row items-center justify-between gap-2">
            <Button
              variant="ghost"
              className="min-w-0 flex-1 justify-start px-0"
              onPress={() =>
                navigation.open({ pathname: '/venue/[id]', params: { id: visit.venueId } })
              }
            >
              <Text className="text-left font-semibold">{visit.venueName}</Text>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('Options for %{v0}', { v0: visit.venueName })}
              onPress={() => setOptions(visit.operationId)}
            >
              <Icon as={MoreHorizontal} size={22} />
            </Button>
          </View>
          <Text>
            {new Date(visit.occurredAt).toLocaleString(locale, visitTime)} ·{' '}
            {visit.audience === 'private'
              ? t('Only me')
              : visit.audience === 'group'
                ? t('This evening’s group')
                : t('Friends')}
          </Text>
          {visit.pending ? (
            <Text>
              {t(
                visit.review
                  ? 'Sharing needs review · save privately or remove this visit'
                  : 'Pending synchronization',
              )}
            </Text>
          ) : null}
          <View className="flex-row flex-wrap gap-1">
            {visit.endedAt !== null ? (
              <Text>
                {t('Sharing ended at %{v0}', {
                  v0: new Date(visit.endedAt).toLocaleString(locale, visitTime),
                })}
              </Text>
            ) : visit.audience !== 'private' ? (
              <Button
                size="sm"
                variant="ghost"
                onPress={() => {
                  const visits = privacyBackend?.getVisitJournal();
                  void visits
                    ?.end(visit.operationId)
                    .then(() => visits.flush())
                    .catch((value) => setError(value.message));
                }}
              >
                <Text>{t('Leave this place')}</Text>
              </Button>
            ) : null}
            {visit.audience !== 'private' ? (
              <Button size="sm" variant="ghost" onPress={() => restrict(visit.operationId, false)}>
                <Text>{t(visit.review ? 'Save privately' : 'Stop sharing')}</Text>
              </Button>
            ) : null}
          </View>
          {options === visit.operationId ? (
            <PlanOptions title={visit.venueName} close={() => setOptions(null)}>
              <Button
                variant="ghost"
                disabled={!backend || !visit.id || visit.pending}
                onPress={() => {
                  setEditing(visit.operationId);
                  setOptions(null);
                }}
              >
                <Text>{t('Correct venue or time')}</Text>
              </Button>
              <Button
                variant="ghost"
                onPress={() => {
                  restrict(visit.operationId, true);
                  setOptions(null);
                }}
              >
                <Text className="text-destructive">{t('Delete visit')}</Text>
              </Button>
            </PlanOptions>
          ) : null}
          {editing === visit.operationId ? (
            <VisitCorrection key={visit.operationId} visit={visit} done={() => setEditing(null)} />
          ) : null}
        </View>
      ))}
      {journalVisits(journal).length > visible ? (
        <Button variant="outline" onPress={() => setVisible(visible + 30)}>
          <Text>{t('More visits')}</Text>
        </Button>
      ) : null}
      {cursor ? (
        <Button variant="outline" onPress={() => setCursor(null)}>
          <Text>{t('Latest visits')}</Text>
        </Button>
      ) : null}
      {history.data && !history.data.isDone ? (
        <Button variant="outline" onPress={() => setCursor(history.data!.continueCursor)}>
          <Text>{t('Older visits')}</Text>
        </Button>
      ) : null}
    </>
  );
}

function VisitCorrection({ visit, done }: { visit: CachedVisit; done: () => void }) {
  const { backend } = useSocial(),
    { t } = useTranslation();
  const initial = eventCivilInput({
    kind: 'time',
    start: visit.occurredAt,
    end: visit.occurredAt + 3_600_000,
    timeZone: visit.timeZone,
  });
  const [date, setDate] = useState(initial.date),
    [time, setTime] = useState(initial.time),
    [occurrence, setOccurrence] = useState(initial.occurrence),
    [venueId, setVenueId] = useState(visit.venueId),
    [search, setSearch] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [operationId] = useState(() => uniqueId('edit_'));
  const [submitted, setSubmitted] = useState<{
    operationId: string;
    visitId: Id<'visits'>;
    expectedVenueId: string;
    expectedOccurredAt: number;
    venueId: string;
    occurredAt: number;
  } | null>(null);
  const visibleVenues = useVisibleVenues();
  const matches = search.trim()
    ? visibleVenues
        .filter((venue) =>
          venue.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
        )
        .slice(0, 8)
    : [];
  return (
    <Card className="gap-2 p-3">
      <Text>{t('Changes make this visit private.')}</Text>
      <Text>
        {t('Selected place')}:{' '}
        {visibleVenues.find((venue) => venue.id === venueId)?.name ?? visit.venueName}
      </Text>
      <Input
        accessibilityLabel={t('Find a place')}
        value={search}
        onChangeText={setSearch}
        editable={!busy && !submitted}
      />
      {matches.map((venue) => (
        <Button
          key={venue.id}
          variant="outline"
          disabled={busy || Boolean(submitted)}
          accessibilityRole="radio"
          accessibilityState={{ checked: venue.id === venueId }}
          onPress={() => {
            setVenueId(venue.id);
            setSearch('');
          }}
        >
          <Text>{venue.name}</Text>
        </Button>
      ))}
      <EventSchedule
        date={date}
        time={time}
        timeZone={visit.timeZone}
        requiredTime
        disabled={busy || Boolean(submitted)}
        onChange={(nextDate, nextTime) => {
          setDate(nextDate);
          setTime(nextTime);
          setOccurrence(undefined);
        }}
      />
      {error.includes('clocks repeat') ? (
        <>
          {(['earlier', 'later'] as const).map((value) => (
            <Button
              key={value}
              variant="outline"
              accessibilityRole="radio"
              accessibilityState={{ checked: occurrence === value }}
              onPress={() => setOccurrence(value)}
            >
              <Text>{t(value === 'earlier' ? 'First occurrence' : 'Second occurrence')}</Text>
            </Button>
          ))}
        </>
      ) : null}
      {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
      <Button
        disabled={!backend || busy}
        onPress={() => {
          if (!backend || !visit.id || busy) return;
          setBusy(true);
          setError('');
          void (async () => {
            const when = eventWhen(date, time, visit.timeZone, 1, occurrence);
            if (when.kind !== 'time' || when.start > Date.now())
              throw Error('Choose a valid visit time in the past.');
            const input = submitted ?? {
              operationId,
              visitId: visit.id as Id<'visits'>,
              expectedVenueId: visit.venueId,
              expectedOccurredAt: visit.occurredAt,
              venueId,
              occurredAt: when.start,
            };
            setSubmitted(input);
            await backend.mutation(api.social.correctVisit, input);
            const page = await backend.query(api.social.reconcileVisits, {
              operationIds: [visit.operationId],
            });
            await backend.getVisitJournal()?.mergePage(page, [visit.operationId]);
            done();
          })()
            .catch((value) => setError(value.message))
            .finally(() => setBusy(false));
        }}
      >
        <Text>{t(submitted ? 'Retry correction' : 'Save private correction')}</Text>
      </Button>
      <Button variant="outline" disabled={busy} onPress={done}>
        <Text>{t('Cancel')}</Text>
      </Button>
    </Card>
  );
}
