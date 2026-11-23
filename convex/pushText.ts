import { visibleSharedText } from '../src/lib/content-safety';

// Plain, bounded display text only. Never put credentials, notes or invite links here.
function text(value: string | undefined, fallback: string, limit = 80) {
  const clean = visibleSharedText(value ?? '', fallback)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const chars = Array.from(clean || fallback);
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('');
}
export function groupPushText(
  event: {
    kind: string;
    memberName: string;
    venueName: string;
  },
  language: string,
  groupName?: string,
) {
  const nb = language === 'nb',
    actor = text(event.memberName, nb ? 'Noen i gruppen' : 'Someone in your group'),
    venue = text(event.venueName, nb ? 'et sted' : 'a venue'),
    invite = event.kind === 'come-here';
  return {
    title: invite
      ? nb
        ? 'Bli med gruppen'
        : 'Join your group'
      : nb
        ? 'Innsjekking i gruppen'
        : 'Group check-in',
    body:
      (invite
        ? nb
          ? `${actor} inviterer deg til ${venue}.`
          : `${actor} invited you to join them at ${venue}.`
        : nb
          ? `${actor} sjekket inn på ${venue}.`
          : `${actor} checked in at ${venue}.`) + (groupName ? ` · ${text(groupName, '')}` : ''),
  };
}
type EventDetails = {
  title: string;
  state: 'tentative' | 'confirmed' | 'cancelled';
  place?: string;
  when:
    | { kind: 'date'; date: string; timeZone: string }
    | { kind: 'time'; start: number; end: number; timeZone: string };
};
export function socialPushText(
  input: {
    kind: string;
    actor: string;
    venue?: string;
    event?: EventDetails;
    response?: 'none' | 'in' | 'maybe' | 'out';
  },
  language: string,
) {
  const nb = language === 'nb',
    actor = text(input.actor, nb ? 'En venn' : 'A friend'),
    e = input.event;
  if (input.kind === 'friend-accepted')
    return {
      title: nb ? 'Ny venn på Gaute' : 'New friend on Gaute',
      body: nb
        ? `${actor} godtok venneinvitasjonen din.`
        : `${actor} accepted your friend invitation.`,
    };
  if (input.kind === 'group-invite')
    return {
      title: nb ? 'Du er invitert' : "You're invited",
      body: nb
        ? `${actor} inviterte deg til kveldens gruppe.`
        : `${actor} invited you to tonight's group.`,
    };
  if (input.kind === 'join-request')
    return {
      title: nb ? 'Noen vil bli med' : 'Request to join',
      body: nb
        ? `${actor} spør om å bli med på kvelden din.`
        : `${actor} asked to join your evening.`,
    };
  if (input.kind === 'join-approved')
    return {
      title: nb ? 'Du kan bli med' : 'You can join',
      body: nb ? `${actor} godtok forespørselen din.` : `${actor} accepted your request.`,
    };
  if (input.kind === 'join-declined')
    return {
      title: nb ? 'Forespørsel ikke godtatt' : 'Request not accepted',
      body: nb ? 'Forespørselen din ble ikke godtatt.' : 'Your request was not accepted.',
    };
  if (input.kind === 'cheer')
    return {
      title: nb ? 'Skål!' : 'Cheers!',
      body: nb ? `${actor} skålte for kvelden din.` : `${actor} cheered your evening.`,
    };
  if (input.kind === 'check-in')
    return {
      title: nb ? 'En venn sjekket inn' : 'Friend check-in',
      body: nb
        ? `${actor} sjekket inn på ${text(input.venue, 'et sted')}.`
        : `${actor} checked in at ${text(input.venue, 'a venue')}.`,
    };
  const name = text(e?.title, nb ? 'Arrangement' : 'Event', 100);
  let title: string, body: string;
  if (input.kind === 'event-response') {
    title = nb ? 'Svar på invitasjon' : 'Invitation response';
    const responses = nb
      ? {
          in: 'blir med på',
          maybe: 'blir kanskje med på',
          out: 'kan ikke bli med på',
          none: 'svarte på',
        }
      : { in: 'is coming to', maybe: 'might join', out: 'cannot make', none: 'responded to' };
    body = `${actor} ${responses[input.response ?? 'none']} «${name}».`;
  } else if (input.kind === 'event-reminder') {
    title = nb ? 'Påminnelse om arrangement' : 'Event reminder';
    body = nb ? `Husk «${name}» med ${actor}.` : `Reminder: «${name}» with ${actor}.`;
  } else if (input.kind === 'event-invite') {
    title = nb ? 'Du er invitert' : "You're invited";
    body = nb ? `${actor} inviterte deg til «${name}».` : `${actor} invited you to «${name}».`;
  } else {
    title =
      e?.state === 'cancelled'
        ? nb
          ? 'Arrangement avlyst'
          : 'Event cancelled'
        : nb
          ? 'Arrangement oppdatert'
          : 'Event updated';
    body =
      e?.state === 'cancelled'
        ? nb
          ? `${actor} avlyste «${name}».`
          : `${actor} cancelled «${name}».`
        : nb
          ? `${actor} oppdaterte «${name}».`
          : `${actor} updated «${name}».`;
  }
  if (e && e.state !== 'cancelled') {
    let date = '';
    try {
      date = new Intl.DateTimeFormat(nb ? 'nb-NO' : 'en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        ...(e.when.kind === 'time'
          ? {
              hour: '2-digit',
              minute: '2-digit',
              hourCycle: 'h23' as const,
              timeZone: e.when.timeZone,
              timeZoneName: 'short' as const,
            }
          : { timeZone: 'UTC' }),
      }).format(e.when.kind === 'time' ? e.when.start : new Date(e.when.date + 'T12:00:00Z'));
    } catch {
      /* Legacy malformed dates must not block delivery. */
    }
    const place = input.venue || e.place;
    body += [date, place ? text(place, '') : '']
      .filter(Boolean)
      .map((p) => ` · ${p}`)
      .join('');
  }
  return { title, body };
}
