/** The inputs are bounded server-authorized projections, never raw history. */
type Presence = {
  personId: string;
  displayName: string;
  venueId: string;
  venueName: string;
  checkedInAt: number;
  expiresAt: number;
  activityGroupKey: string;
};
type Intent = {
  personId: string;
  displayName: string;
  kind: 'available' | 'heading';
  occurredAt: number;
  expiresAt: number;
  venueId: string | null;
  venueName: string | null;
  eta: number | null;
  activityGroupKey: string;
};
type Inbox = {
  id: string;
  actorId: string;
  displayName: string;
  kind: string;
  createdAt: number;
  activityAt: number;
  activityGroupKey: string;
  eventId: string | null;
  venueId: string | null;
  venueName: string | null;
};
export type ActivityItem =
  | { kind: 'check-in'; at: number; venueId: string; venueName: string; active: boolean }
  | {
      kind: 'intent';
      at: number;
      status: Intent['kind'];
      venueId: string | null;
      venueName: string | null;
      eta: number | null;
    }
  | { kind: 'event'; at: number; eventId: string; update: string }
  | { kind: 'friend'; at: number };
export type SocialActivity = {
  key: string;
  personId: string;
  displayName: string;
  at: number;
  items: ActivityItem[];
};
/** Discovery excludes addressed invitations, responses and reminders owned by Inbox. */
export function publishedActivity(input: { presence: Presence[]; inbox: Inbox[] }, now: number) {
  return socialActivity(
    {
      presence: input.presence,
      intents: [],
      inbox: input.inbox.filter((item) => item.kind === 'check-in'),
    },
    now,
  );
}
export function socialActivity(
  input: { presence: Presence[]; intents: Intent[]; inbox: Inbox[] },
  now: number,
): SocialActivity[] {
  const groups = new Map<string, SocialActivity>();
  function add(key: string, personId: string, displayName: string, item: ActivityItem) {
    const group = groups.get(key) ?? { key, personId, displayName, at: item.at, items: [] };
    const itemKey = (value: ActivityItem) => value.kind;
    const index = group.items.findIndex((value) => itemKey(value) === itemKey(item));
    if (index < 0) group.items.push(item);
    else if (item.at >= group.items[index].at) group.items[index] = item;
    if (item.at >= group.at) {
      group.personId = personId;
      group.displayName = displayName;
    }
    group.at = Math.max(group.at, item.at);
    groups.set(key, group);
  }
  for (const row of input.inbox) {
    if (row.kind === 'check-in' && row.venueId)
      add(row.activityGroupKey, row.actorId, row.displayName, {
        kind: 'check-in',
        at: row.activityAt,
        venueId: row.venueId,
        venueName: row.venueName ?? '',
        active: false,
      });
    else if (row.eventId)
      add(row.activityGroupKey, row.actorId, row.displayName, {
        kind: 'event',
        at: row.createdAt,
        eventId: row.eventId,
        update: row.kind,
      });
    else if (row.kind === 'friend-accepted')
      add(row.activityGroupKey, row.actorId, row.displayName, {
        kind: 'friend',
        at: row.createdAt,
      });
  }
  for (const row of input.intents)
    if (row.expiresAt > now)
      add(row.activityGroupKey, row.personId, row.displayName, {
        kind: 'intent',
        at: row.occurredAt,
        status: row.kind,
        venueId: row.venueId,
        venueName: row.venueName,
        eta: row.eta,
      });
  for (const row of input.presence)
    if (row.expiresAt > now)
      add(row.activityGroupKey, row.personId, row.displayName, {
        kind: 'check-in',
        at: row.checkedInAt,
        venueId: row.venueId,
        venueName: row.venueName,
        active: true,
      });
  for (const group of groups.values()) {
    const arrival = group.items.find((item) => item.kind === 'check-in');
    group.items = group.items.filter(
      (item) => !(item.kind === 'intent' && arrival && arrival.at >= item.at),
    );
    group.items.sort((a, b) => b.at - a.at);
  }
  return [...groups.values()]
    .sort((a, b) => b.at - a.at || a.key.localeCompare(b.key))
    .slice(0, 50);
}

export type FriendRow = {
  personId: string;
  displayName: string;
  at: number;
  /** The newest thing this friend shared. */
  latest: ActivityItem;
  /** Older updates, kept in the Inbox rather than repeated in the feed. */
  earlier: number;
};
/**
 * The Friends feed shows one row per person. Evenings and plans stay separate
 * in `socialActivity` (and the Inbox); the feed only needs each friend's latest.
 */
export function friendRows(activity: SocialActivity[]): FriendRow[] {
  const rows = new Map<string, FriendRow>();
  for (const group of activity) {
    const row = rows.get(group.personId);
    if (!row) {
      const [latest, ...rest] = group.items;
      if (latest)
        rows.set(group.personId, {
          personId: group.personId,
          displayName: group.displayName,
          at: group.at,
          latest,
          earlier: rest.length,
        });
    } else row.earlier += group.items.length;
  }
  return [...rows.values()];
}
