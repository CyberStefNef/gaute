import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import { View } from 'react-native';
import Star from 'lucide-react-native/icons/star';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import Eye from 'lucide-react-native/icons/eye';
import LockKeyhole from 'lucide-react-native/icons/lock-keyhole';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { useStore } from '@/lib/store';
import { Card } from './ui/card';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import type { GroupRatingRound } from '@/lib/shared-protocol';

const descriptions = ['Poor', 'Okay', 'Good', 'Great', 'Excellent'];
export function GroupRatings({
  venueId,
  venueName,
}: { venueId?: string; venueName?: string } = {}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const s = useStore(
    useShallow((state) => ({
      currentMemberId: state.currentMemberId,
      groupAdminMemberId: state.groupAdminMemberId,
      groupClosed: state.groupClosed,
      leftTonight: state.leftTonight,
      groupCurrentVenueId: state.groupCurrentVenueId,
      groupMembers: state.groupMembers,
      groupRounds: state.groupRounds,
      isGroupAdmin: state.isGroupAdmin,
      plan: state.plan,
      readonly: state.readonly,
      revealRatingRound: state.revealRatingRound,
      shared: state.shared,
      startRatingRound: state.startRatingRound,
      voteRating: state.voteRating,
    })),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false),
    [history, setHistory] = useState(false);
  if (!s.shared || s.groupClosed || s.leftTonight) return null;
  const venues = [
    ...new Map(s.plan.map((p) => [p.venueId, { id: p.venueId, name: p.venue }])).values(),
  ];
  const voting = [...s.groupRounds]
    .reverse()
    .filter((r) => r.status === 'voting' && (!venueId || r.venueId === venueId));
  const revealed = [...s.groupRounds]
    .reverse()
    .filter((r) => r.status === 'revealed' && (!venueId || r.venueId === venueId));
  const creatorName =
    s.groupMembers.find((m) => m.id === s.groupAdminMemberId)?.name || t('Group member');
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setChoosing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your rating. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-3">
      {s.isGroupAdmin && (
        <View>
          <Button
            variant="ghost"
            size="sm"
            className={venueId ? 'self-start' : 'self-end'}
            disabled={busy || !venues.length || (Boolean(venueId) && voting.length > 0)}
            onPress={() =>
              venueId
                ? void run(() => s.startRatingRound(venueId, venueName || ''))
                : setChoosing(!choosing)
            }
            accessibilityState={{ expanded: choosing }}
          >
            <Star size={18} color={colors.primary} />
            <Text>
              {venueId
                ? t('Rate this stop')
                : choosing
                  ? t('Cancel')
                  : voting.length
                    ? t('Rate another bar')
                    : t('Rate a bar')}
            </Text>
          </Button>
          {!venues.length && (
            <Text className="mt-2 text-sm text-muted-foreground">
              {t('Add a bar to the plan first.')}
            </Text>
          )}
          {choosing && (
            <Card className="mt-2 gap-1 p-2">
              {[...venues]
                .sort(
                  (a, b) =>
                    Number(b.id === s.groupCurrentVenueId) - Number(a.id === s.groupCurrentVenueId),
                )
                .map((venue) => (
                  <Button
                    key={venue.id}
                    variant="ghost"
                    disabled={busy || voting.some((r) => r.venueId === venue.id)}
                    className="h-auto min-h-11 justify-start rounded-xl"
                    accessibilityLabel={t('Start rating ') + venue.name}
                    onPress={() => void run(() => s.startRatingRound(venue.id, venue.name))}
                  >
                    <Text className="min-w-0 flex-1 text-left">{venue.name}</Text>
                    {venue.id === s.groupCurrentVenueId && (
                      <Text className="text-xs text-muted-foreground">{t('Meeting point')}</Text>
                    )}
                  </Button>
                ))}
            </Card>
          )}
        </View>
      )}
      {!venueId && !voting.length && !revealed.length && (
        <View className="gap-2 py-4">
          <Text className="font-semibold">{t('No ratings yet')}</Text>
          <Text className="text-sm leading-5 text-muted-foreground">
            {s.isGroupAdmin
              ? t('Choose a bar, then everyone rates it from 1 to 5.')
              : t('%{v0} can start a rating for the group.', { v0: creatorName })}
          </Text>
        </View>
      )}
      {voting.map((round) => (
        <RatingRound
          key={round.id}
          round={round}
          busy={busy}
          onVote={(score) => void run(() => s.voteRating(round.id, score))}
          onReveal={() => void run(() => s.revealRatingRound(round.id))}
        />
      ))}
      {revealed[0] && (
        <RatingRound
          key={revealed[0].id}
          round={revealed[0]}
          busy={busy}
          onVote={() => {}}
          onReveal={() => {}}
        />
      )}
      {revealed.length > 1 && (
        <Accordion
          type="single"
          collapsible
          value={history ? 'history' : ''}
          onValueChange={(value) => setHistory(value === 'history')}
        >
          <AccordionItem value="history" className="border-0">
            <AccordionTrigger
              className="min-h-11 items-center py-2"
              accessibilityLabel={t('Past ratings ·') + ' ' + (revealed.length - 1)}
            >
              <Text>
                {t('Past ratings ·')} {revealed.length - 1}
              </Text>
            </AccordionTrigger>
            <AccordionContent className="pb-0">
              <View className="gap-3">
                {revealed.slice(1).map((round) => (
                  <RatingRound
                    key={round.id}
                    round={round}
                    busy={busy}
                    onVote={() => {}}
                    onReveal={() => {}}
                  />
                ))}
              </View>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </View>
  );
}
function RatingRound({
  round,
  busy,
  onVote,
  onReveal,
}: {
  round: GroupRatingRound;
  busy: boolean;
  onVote: (score: number) => void;
  onReveal: () => void;
}) {
  const { t, number } = useTranslation();
  const { colors } = useAppTheme();
  const s = useStore(
    useShallow((state) => ({
      currentMemberId: state.currentMemberId,
      groupAdminMemberId: state.groupAdminMemberId,
      groupClosed: state.groupClosed,
      leftTonight: state.leftTonight,
      groupCurrentVenueId: state.groupCurrentVenueId,
      groupMembers: state.groupMembers,
      groupRounds: state.groupRounds,
      isGroupAdmin: state.isGroupAdmin,
      plan: state.plan,
      readonly: state.readonly,
      revealRatingRound: state.revealRatingRound,
      shared: state.shared,
      startRatingRound: state.startRatingRound,
      voteRating: state.voteRating,
    })),
  );
  const [options, setOptions] = useState(false),
    [showMembers, setShowMembers] = useState(false);
  const eligible =
    !s.readonly && !!s.currentMemberId && round.eligibleMemberIds.includes(s.currentMemberId);
  const submitted = round.submittedMemberIds.length,
    total = round.eligibleMemberIds.length;
  const memberName = (id: string) =>
    (s.groupMembers.find((m) => m.id === id)?.name || t('Group member')) +
    (id === s.currentMemberId ? t(' (you)') : '');
  const waiting = round.eligibleMemberIds.filter((id) => !round.submittedMemberIds.includes(id));
  const scores = round.status === 'revealed' ? round.ratings || [] : [];
  const average = scores.length
    ? scores.reduce((sum, r) => sum + r.score, 0) / scores.length
    : undefined;
  return (
    <Card className="gap-3 p-3">
      <View className="flex-row items-start gap-2">
        <Text className="min-w-0 flex-1 font-semibold">{round.venueName}</Text>
        {round.status === 'voting' && s.isGroupAdmin && (
          <Button
            size="icon"
            variant="ghost"
            className="-mr-1 -mt-2"
            disabled={busy}
            accessibilityLabel={t('Rating options for ') + round.venueName}
            accessibilityState={{ expanded: options }}
            onPress={() => setOptions(!options)}
          >
            <Ellipsis size={20} color={colors.mutedForeground} />
          </Button>
        )}
      </View>
      {round.status === 'voting' ? (
        <>
          <View className="gap-2">
            <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
              {t('%{submitted} of %{total} rated', { submitted, total })}
            </Text>
            <View className="h-1 overflow-hidden rounded-full bg-secondary">
              <View
                className="h-1 rounded-full bg-primary"
                style={{ width: `${total ? (submitted / total) * 100 : 0}%` }}
              />
            </View>
          </View>
          {eligible ? (
            <>
              <View
                accessibilityLabel={t('Your rating for ') + round.venueName}
                className="flex-row gap-2"
              >
                {[1, 2, 3, 4, 5].map((score) => (
                  <Button
                    variant={round.myScore === score ? 'secondary' : 'outline'}
                    size="icon"
                    key={score}
                    accessibilityRole="button"
                    accessibilityLabel={t('Rate %{v0} %{v1} out of 5 stars, %{v2}', {
                      v0: round.venueName,
                      v1: score,
                      v2: t(descriptions[score - 1]),
                    })}
                    accessibilityState={{
                      selected: round.myScore === score,
                      disabled: busy,
                    }}
                    disabled={busy}
                    onPress={() => onVote(score)}
                    className={
                      'h-12 w-0 flex-1 items-center justify-center rounded-xl ' +
                      (round.myScore === score ? 'bg-secondary' : 'bg-background')
                    }
                  >
                    <Star
                      size={26}
                      color={colors.primary}
                      fill={(round.myScore || 0) >= score ? '#FFD700' : 'transparent'}
                    />
                  </Button>
                ))}
              </View>
              <Text accessibilityLiveRegion="polite" className="text-sm">
                {busy
                  ? t('Saving…')
                  : round.myScore
                    ? t('Your rating: %{v0}/5 · %{v1} · Saved', {
                        v0: round.myScore,
                        v1: t(descriptions[round.myScore - 1]),
                      })
                    : t('Tap a star to rate this bar')}
              </Text>
            </>
          ) : (
            <Text className="text-sm text-muted-foreground">
              {s.readonly
                ? t('View only · results appear after everyone rates.')
                : t('You joined after this rating started. You can rate the next bar.')}
            </Text>
          )}
          <View className="flex-row items-start gap-2">
            <LockKeyhole size={13} color={colors.mutedForeground} style={{ marginTop: 3 }} />
            <Text className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
              {t('Scores stay hidden until everyone rates.')}
              {round.myScore && eligible ? t(' You can change yours until then.') : ''}
            </Text>
          </View>
          {waiting.length > 0 && (
            <Text className="text-xs leading-5 text-muted-foreground">
              {t('Waiting for')} {waiting.map(memberName).join(', ')}
            </Text>
          )}
          {options && s.isGroupAdmin && (
            <View className="gap-2 border-t border-border pt-3">
              <Text className="text-sm text-muted-foreground">
                {t('Reveal now and close voting for everyone?')}
              </Text>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || submitted === 0}
                onPress={onReveal}
              >
                <Eye size={16} color={colors.primary} />
                <Text>{t('revealRatingCount', { count: submitted })}</Text>
              </Button>
              <Button variant="ghost" size="sm" onPress={() => setOptions(false)}>
                <Text>{t('Cancel')}</Text>
              </Button>
            </View>
          )}
        </>
      ) : (
        <>
          <View className="flex-row items-center gap-2">
            <Star size={24} color={colors.primary} fill="#FFD700" />
            <Text className="text-3xl font-bold text-primary">
              {average === undefined ? '—' : number(average)}
              <Text className="text-sm text-muted-foreground"> / 5</Text>
            </Text>
            <Text className="ml-auto text-xs text-muted-foreground">
              {t('ratingCount', { count: scores.length })} {t('· Revealed')}
            </Text>
          </View>
          {(showMembers ? scores : scores.slice(0, 3)).map((r) => (
            <View key={r.memberId} className="flex-row items-center justify-between gap-3">
              <Text className="min-w-0 flex-1 text-sm">{memberName(r.memberId)}</Text>
              <View className="flex-row items-center gap-1">
                <Text className="text-sm font-semibold">{r.score}</Text>
                <Star size={13} color={colors.primary} fill="#FFD700" />
              </View>
            </View>
          ))}
          {scores.length > 3 && (
            <Button
              variant="ghost"
              size="sm"
              onPress={() => setShowMembers(!showMembers)}
              accessibilityState={{ expanded: showMembers }}
            >
              <Text>{showMembers ? t('Show less') : t('All ratings')}</Text>
            </Button>
          )}
          {scores.length === 0 && (
            <Text className="text-sm text-muted-foreground">
              {t('Closed without any ratings.')}
            </Text>
          )}
        </>
      )}
    </Card>
  );
}
