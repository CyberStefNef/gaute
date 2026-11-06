import { useShallow } from 'zustand/react/shallow';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useStore } from '@/lib/store';
import { useSocial, useVisitJournal } from '@/lib/social-context';
import { journalVisits } from '@/lib/social-visit-journal';
import { resolveSocialNight } from '@/lib/social-night';
import { uniqueId } from '@/lib/unique-id';
import { useTranslation } from '@/lib/language';
import type { Translator } from '@/lib/i18n';
import { plannedBars, type PlannedBar } from '@/lib/tonight';
import { TonightBar } from './tonight-bar';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function GroupJourney() {
  const s = useStore(
      useShallow((state) => ({
        currentMemberId: state.currentMemberId,
        groupCurrentVenueId: state.groupCurrentVenueId,
        groupCurrentVenueName: state.groupCurrentVenueName,
        groupMembers: state.groupMembers,
        groupTravel: state.groupTravel,
        journey: state.journey,
        plan: state.plan,
        readonly: state.readonly,
      })),
    ),
    { t } = useTranslation();
  const [editing, setEditing] = useState<string>();
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const bars = plannedBars(s.plan),
    travel = s.groupTravel;
  const here = bars.find((p) => p.bar.venueId === s.groupCurrentVenueId);
  const destination = bars.find((p) => p.bar.venueId === travel?.venueId);
  const past = bars.filter(
    (p) =>
      p.bar.venueId !== destination?.bar.venueId &&
      ((travel && p === here) || (p.done && p !== here)),
  );
  const next = bars.filter((p) => !past.includes(p) && p !== here && p !== destination);
  const me = s.groupMembers.find((m) => m.id === s.currentMemberId);
  const { privacyBackend } = useSocial();
  const journal = useVisitJournal();
  async function move(action: 'travel' | 'arrive' | 'cancel', id?: string) {
    setBusy(true);
    setError('');
    try {
      await s.journey(action, id, minutes);
      if (action === 'arrive' && id) {
        const venueName = bars.find((p) => p.bar.venueId === id)?.bar.venue;
        const store = privacyBackend?.getVisitJournal();
        if (store && venueName && journal.ready) logPrivateVisit(store, journal, id, venueName);
      }
      setEditing(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not update the journey. Try again.'));
    } finally {
      setBusy(false);
    }
  }
  function edit(id: string) {
    setEditing(editing === id ? undefined : id);
    const remaining =
      travel?.venueId === id
        ? Math.max(1, (Date.parse(travel.arrivesAt) - Date.parse(travel.startedAt)) / 60000)
        : 15;
    setMinutes([5, 15, 30, 60].find((value) => value >= remaining) || 60);
    setError('');
  }
  function row(entry: PlannedBar, stage: string, action?: 'travel' | 'arrive') {
    const id = entry.bar.venueId,
      isTravel = travel?.venueId === id;
    const people = s.groupMembers.filter((member) =>
      isTravel ? member.travel?.venueId === id : member.checkedInVenueId === id,
    );
    return (
      <TonightBar
        key={id}
        entry={entry}
        first={bars[0] === entry}
        last={bars[bars.length - 1] === entry}
        stage={stage}
        compact={stage === t('Later') || stage === t('Visited')}
        action={
          !s.readonly && action && editing !== id ? (
            <>
              {/* The group may be on its way or already through the door; offer both. */}
              {action === 'travel' && (
                <Button
                  className="flex-1"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onPress={() => edit(id)}
                >
                  <Text>{t('Head here')}</Text>
                </Button>
              )}
              <Button
                className="flex-1"
                size="sm"
                variant="secondary"
                disabled={busy}
                onPress={() => void move('arrive', id)}
              >
                <Text>{t('We’re here')}</Text>
              </Button>
            </>
          ) : undefined
        }
      >
        {isTravel && travel && (
          <ArrivalEstimate key={travel.arrivesAt} arrivesAt={travel.arrivesAt} />
        )}
        {!!people.length && (
          <Text className="mt-2 text-xs text-muted-foreground">
            {people.map((m) => m.name).join(' · ')}
          </Text>
        )}
        {!s.readonly && action && isTravel && editing !== id ? (
          <Button
            className="self-start"
            size="sm"
            variant="ghost"
            disabled={busy}
            onPress={() => edit(id)}
          >
            <Text>{t('Change arrival')}</Text>
          </Button>
        ) : null}
        {!s.readonly && !action && stage === t('Here now') && me?.checkedInVenueId !== id && (
          <Button
            className="mt-2"
            variant="secondary"
            disabled={busy}
            onPress={() => void move('arrive', id)}
          >
            <Text>{t('I’m here too')}</Text>
          </Button>
        )}
        {editing === id && !s.readonly && (
          <View className="mt-3 gap-2 border-t border-border pt-3">
            <Text className="text-xs text-muted-foreground">{t('Arriving in about')}</Text>
            <View className="flex-row gap-2">
              {[5, 15, 30, 60].map((value) => (
                <Button
                  key={value}
                  size="sm"
                  className="flex-1 px-1"
                  variant={minutes === value ? 'secondary' : 'outline'}
                  disabled={busy}
                  accessibilityLabel={t('Arrive in %{minutes} minutes', { minutes: value })}
                  accessibilityState={{ selected: minutes === value }}
                  onPress={() => setMinutes(value)}
                >
                  <Text>
                    {value} {t('min')}
                  </Text>
                </Button>
              ))}
            </View>
            <Button disabled={busy} onPress={() => void move('travel', id)}>
              <Text>{busy ? t('Saving…') : isTravel ? t('Update arrival') : t('Head here')}</Text>
            </Button>
            {isTravel && (
              <Button variant="ghost" size="sm" disabled={busy} onPress={() => void move('cancel')}>
                <Text>{t('Cancel journey')}</Text>
              </Button>
            )}
            <Button variant="ghost" size="sm" disabled={busy} onPress={() => setEditing(undefined)}>
              <Text>{t('Cancel')}</Text>
            </Button>
          </View>
        )}
      </TonightBar>
    );
  }
  return (
    <View accessibilityLabel={t('Tonight’s journey')} className="gap-1">
      {past.map((entry) => row(entry, t('Visited')))}
      {travel ? (
        destination ? (
          row(destination, t('On our way'), 'arrive')
        ) : (
          <View className="gap-2 rounded-xl border border-border bg-card p-3">
            <Text>{t('Destination removed from the plan')}</Text>
            {!s.readonly && (
              <Button variant="outline" disabled={busy} onPress={() => void move('cancel')}>
                <Text>{t('Cancel journey')}</Text>
              </Button>
            )}
          </View>
        )
      ) : here ? (
        row(here, t('Here now'))
      ) : s.groupCurrentVenueName ? (
        <View className="mb-2 gap-1 rounded-xl border border-border bg-card p-3">
          <Text className="text-xs font-semibold text-primary">{t('Here now')}</Text>
          <Text className="font-semibold">{s.groupCurrentVenueName}</Text>
        </View>
      ) : null}
      {next.map((entry, index) =>
        row(
          entry,
          index === 0 ? t('Up next') : t('Later'),
          !travel && index === 0 ? 'travel' : undefined,
        ),
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="py-2 text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </View>
  );
}

type VisitJournalStore = NonNullable<
  ReturnType<NonNullable<ReturnType<typeof useSocial>['privacyBackend']>['getVisitJournal']>
>;
/**
 * Arriving with the group also keeps a private visit in your own history. It is
 * never shared; sharing stays an explicit check-in on the venue page.
 */
function logPrivateVisit(
  store: VisitJournalStore,
  journal: ReturnType<typeof useVisitJournal>,
  venueId: string,
  venueName: string,
) {
  const now = Date.now();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tonight = resolveSocialNight(now, timeZone).expiresAt;
  const already = journalVisits(journal).some(
    (row) =>
      row.venueId === venueId &&
      resolveSocialNight(row.occurredAt, row.timeZone).expiresAt === tonight,
  );
  if (already) return;
  void store
    .save(
      {
        operationId: uniqueId(),
        venueId,
        occurredAt: now,
        timeZone,
        audience: 'private',
        privacyRevision: 0,
        // Recorded in your history without replacing what the group sees.
        historyOnly: true,
      },
      venueName,
    )
    .then(() => store.flush())
    // The group arrival already succeeded; a missing private log must not undo it.
    .catch(() => {});
}

function ArrivalEstimate({ arrivesAt }: { arrivesAt: string }) {
  const { t, locale } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text accessibilityLiveRegion="polite" className="mt-2 text-sm text-primary">
      {arrivalText(arrivesAt, now, locale, t)}
    </Text>
  );
}

function arrivalText(arrivesAt: string, now: number, locale: string, t: Translator) {
  const arrival = Date.parse(arrivesAt);
  const current = Math.max(now, Date.now());
  return arrival <= current
    ? t('Arrival estimate passed · confirm when you get there')
    : t('Around %{time} · ~%{minutes} min', {
        time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
          new Date(arrival),
        ),
        minutes: Math.ceil((arrival - current) / 60000),
      });
}
