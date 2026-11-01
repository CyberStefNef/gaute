import { useShallow } from 'zustand/react/shallow';
import { uniqueId } from '@/lib/unique-id';
import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useStore } from '@/lib/store';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { Text } from '@/components/ui/text';
import { useLinkedVenue } from '@/lib/use-linked-venue';
import { useTranslation } from '@/lib/language';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { EventForm } from '@/components/event-form';
import { resolveSocialNight } from '@/lib/social-night';
import { api } from '../../convex/_generated/api';

export default function AskFriends() {
  const { backend } = useSocial(),
    { t } = useTranslation();
  const { venueId, personId } = useLocalSearchParams<{ venueId?: string; personId?: string }>();
  const store = useStore(
    useShallow((state) => ({
      currentGroupProof: state.currentGroupProof,
    })),
  );
  let proof: { token: string; memberToken: string } | undefined;
  try {
    proof = store.currentGroupProof();
  } catch {
    /* No editable group selected. */
  }
  const group = useSocialQuery(
    api.events.groupAudience,
    proof ?? { token: '', memberToken: '' },
    Boolean(proof),
  );
  const { venue, status: venueStatus } = useLinkedVenue(venueId);
  const [busy, setBusy] = useState(false);
  const [initialNight] = useState(() => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { date: resolveSocialNight(Date.now(), timeZone).date, timeZone };
  });
  const [operationId] = useState(() => uniqueId());
  return (
    <Screen>
      <ScreenHeader title={t('Ask friends')} />
      <ScreenScroll>
        <SocialEntry>
          {venueId && !venue ? (
            <Text>{t(venueStatus === 'loading' ? 'Loading prices…' : 'Venue unavailable')}</Text>
          ) : (
            <EventForm
              chooseFriends
              initialInvitee={personId}
              groupAudience={group.data}
              initial={
                venueId
                  ? {
                      title: '',
                      note: '',
                      venueId,
                      place: venue?.name,
                      when: {
                        kind: 'date',
                        date: initialNight.date,
                        timeZone: initialNight.timeZone,
                      },
                    }
                  : undefined
              }
              busy={busy}
              submitLabel="Send private invitation"
              submit={async (input, invitees, ghostExceptionConfirmed, inviteGroup) => {
                if (!backend) return;
                setBusy(true);
                try {
                  const id =
                    inviteGroup && proof && group.data
                      ? await backend.mutation(api.events.createForGroup, {
                          ...input,
                          ...proof,
                          operationId,
                          expectedAudience: group.data.members.map((member) => member.id),
                          ghostExceptionConfirmed,
                        })
                      : await backend.mutation(api.events.create, {
                          ...input,
                          operationId,
                          invitees,
                          ghostExceptionConfirmed,
                        });
                  router.replace({ pathname: '/event/[id]', params: { id } });
                } finally {
                  setBusy(false);
                }
              }}
            />
          )}
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
