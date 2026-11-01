import { useState } from 'react';
import { View } from 'react-native';
import { useSocial } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import type { EventInput } from '../../convex/eventModel';
import { MeetingPlaceInput } from './meeting-place-input';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function EventPlaceSuggestions({
  id,
  scheduleRevision,
  audienceRevision,
  suggestionRevision,
  own,
  suggestions,
  canSuggest,
  organizer,
  initial,
  eventRevision,
  state,
  ghosted,
  audienceNames,
  privacyReady = true,
}: {
  id: Id<'privateEvents'>;
  scheduleRevision: number;
  audienceRevision: number;
  suggestionRevision: number;
  own: { place: string; venueId: string | null } | null;
  suggestions: {
    personId: Id<'people'>;
    displayName?: string;
    place: string;
    venueId: string | null;
  }[];
  canSuggest: boolean;
  organizer: boolean;
  initial: EventInput;
  eventRevision: number;
  state: 'tentative' | 'confirmed';
  ghosted: boolean;
  audienceNames: string;
  privacyReady?: boolean;
}) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const [place, setPlace] = useState(own?.place ?? '');
  const [venueId, setVenueId] = useState<string | undefined>(own?.venueId ?? undefined);
  const [exception, setException] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Action unavailable.');
    } finally {
      setBusy(false);
    }
  }
  function suggest(remove = false) {
    void run(() =>
      backend!.mutation(api.events.suggestPlace, {
        id,
        operationId: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`,
        expectedSuggestionRevision: suggestionRevision,
        expectedScheduleRevision: scheduleRevision,
        expectedAudienceRevision: audienceRevision,
        ...(!remove ? { place, ...(venueId ? { venueId } : {}) } : {}),
        ghostExceptionConfirmed: exception,
      }),
    );
  }
  return (
    <View className="gap-3">
      <Text className="font-semibold">{t('Suggestions')}</Text>
      {(canSuggest && (!own || editing)) || ghosted ? (
        <Text className="text-muted-foreground text-sm">
          {t('To: %{v0}', { v0: audienceNames })}
        </Text>
      ) : null}
      {suggestions.map((suggestion) => (
        <View key={suggestion.personId} className="gap-1">
          <Text className="text-muted-foreground text-sm">{suggestion.displayName}</Text>
          <View className="flex-row items-center gap-2">
            <Text className="min-w-0 flex-1">{suggestion.place}</Text>
            {organizer ? (
              <Button
                size="sm"
                variant="outline"
                disabled={
                  busy ||
                  !privacyReady ||
                  (ghosted && !exception) ||
                  (initial.place === suggestion.place &&
                    (initial.venueId ?? null) === suggestion.venueId)
                }
                onPress={() =>
                  void run(() =>
                    backend!.mutation(api.events.edit, {
                      ...initial,
                      place: suggestion.place,
                      venueId: suggestion.venueId ?? undefined,
                      id,
                      expectedRevision: eventRevision,
                      state,
                      ghostExceptionConfirmed: exception,
                    }),
                  )
                }
              >
                <Text>{t('Meet here')}</Text>
              </Button>
            ) : null}
          </View>
        </View>
      ))}
      {canSuggest && (!own || editing) ? (
        <>
          <MeetingPlaceInput
            value={place}
            venueId={venueId}
            disabled={busy}
            onChange={(value, venue) => {
              setPlace(value);
              setVenueId(venue);
            }}
          />
          <Button
            disabled={busy || !privacyReady || !place.trim() || (ghosted && !exception)}
            onPress={() => suggest()}
          >
            <Text>{t('Suggest place')}</Text>
          </Button>
        </>
      ) : !canSuggest ? (
        <Text className="text-muted-foreground text-sm">
          {t(
            organizer
              ? 'Confirm your reply in Plan options to suggest a place.'
              : 'Accept the invitation to suggest a place.',
          )}
        </Text>
      ) : null}
      {own ? (
        <View className="flex-row flex-wrap gap-2">
          {canSuggest ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onPress={() => {
                setPlace(own.place);
                setVenueId(own.venueId ?? undefined);
                setEditing(!editing);
              }}
            >
              <Text>{t(editing ? 'Cancel' : 'Change suggestion')}</Text>
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" disabled={busy} onPress={() => suggest(true)}>
            <Text>{t('Remove my suggestion')}</Text>
          </Button>
        </View>
      ) : null}
      {ghosted && (canSuggest || organizer) ? (
        <Button
          variant={exception ? 'secondary' : 'outline'}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: exception }}
          onPress={() => setException(!exception)}
        >
          <Text>
            {t('Ghost mode is on. Share only this place action with the event’s invitees.')}
          </Text>
        </Button>
      ) : null}
      {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
    </View>
  );
}
