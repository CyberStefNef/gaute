const ONLINE_ACTION_LIMIT = 20;
const ONLINE_ACTION_BYTES = 512 * 1024;
const ONLINE_ACTION_LIMIT_MESSAGE = 'Retry your unfinished online actions before starting more.';

export class OnlineActionCapacityError extends Error {
  constructor() {
    super(ONLINE_ACTION_LIMIT_MESSAGE);
  }
}

/** Stable equality for explicit retries; object insertion order is not intent. */
export function canonicalActionInput(value: unknown): string {
  return JSON.stringify(value, (_key, entry) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.keys(entry)
            .sort()
            .map((key) => [key, entry[key]]),
        )
      : entry,
  );
}

export function assertOnlineActionCapacity(actions: unknown[]) {
  if (
    actions.length > ONLINE_ACTION_LIMIT ||
    new TextEncoder().encode(JSON.stringify(actions)).byteLength > ONLINE_ACTION_BYTES
  )
    throw new OnlineActionCapacityError();
}

/** Relevant shared state, independent of unrelated votes, notes or counters. */
export function presenceActionState(
  snapshot: import('./shared-protocol').QueueSnapshot,
  memberId: string | undefined,
  input: Record<string, unknown>,
) {
  const metadata = snapshot.metadata;
  const me = metadata?.members.find((member) => member.id === memberId);
  const venues = new Set([metadata?.currentVenueId, input.venueId]);
  return canonicalActionInput({
    groupVersion: metadata?.journeyVersion ?? 0,
    currentVenueId: metadata?.currentVenueId ?? null,
    travel: metadata?.travel ?? null,
    ...(input.scope === 'journey'
      ? {
          memberVersion: me?.presenceVersion ?? 0,
          memberVenueId: me?.checkedInVenueId ?? null,
          memberCheckedInAt: me?.checkedInAt ?? null,
          memberTravel: me?.travel ?? null,
        }
      : {}),
    ...(input.action === 'arrive'
      ? {
          progressVersion: metadata?.planProgressVersion ?? 0,
          progress: snapshot.items
            .filter((item) => !item.deleted && venues.has(item.venueId))
            .map((item) => [item.id, item.done])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        }
      : {}),
  });
}

export function ratingActionState(
  snapshot: import('./shared-protocol').QueueSnapshot,
  roundId: unknown,
) {
  const round = snapshot.metadata?.rounds.find((entry) => entry.id === roundId);
  return canonicalActionInput([
    round?.status ?? null,
    round?.myScore ?? null,
    round?.myScoreVersion ?? 0,
  ]);
}

export function ratingStartActionState(
  snapshot: import('./shared-protocol').QueueSnapshot,
  venueId: unknown,
) {
  return canonicalActionInput(
    (snapshot.metadata?.rounds ?? [])
      .filter((round) => round.venueId === venueId)
      .map((round) => [round.id, round.status])
      .sort((a, b) => a[0].localeCompare(b[0])),
  );
}

export function invitationActionState(
  snapshot: import('./shared-protocol').QueueSnapshot,
  memberId: string | undefined,
) {
  const member = snapshot.metadata?.members.find((entry) => entry.id === memberId);
  return canonicalActionInput([
    member?.presenceVersion ?? 0,
    member?.checkedInVenueId ?? null,
    member?.checkedInAt ?? null,
  ]);
}
