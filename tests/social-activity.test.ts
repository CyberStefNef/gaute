import test from 'node:test';
import assert from 'node:assert/strict';
import { socialActivity } from '../src/lib/social-activity';
const night = 'night:alice:100:200';
const checkIn = {
  personId: 'alice',
  displayName: 'Alice',
  venueId: 'v',
  venueName: 'Place',
  checkedInAt: 120,
  expiresAt: 200,
  activityGroupKey: night,
};
const inbox = {
  id: 'one',
  actorId: 'alice',
  displayName: 'Alice',
  kind: 'check-in',
  createdAt: 110,
  activityAt: 120,
  activityGroupKey: night,
  eventId: null,
  venueId: 'v',
  venueName: 'Place',
};
test('friends activity merges an evening and event updates in chronological order without duplicate arrivals', () => {
  const rows = socialActivity(
    {
      presence: [checkIn],
      intents: [
        {
          personId: 'alice',
          displayName: 'Alice',
          kind: 'heading',
          occurredAt: 105,
          expiresAt: 200,
          venueId: 'v',
          venueName: 'Place',
          eta: 115,
          activityGroupKey: night,
        },
      ],
      inbox: [
        inbox,
        {
          ...inbox,
          id: 'event-old',
          kind: 'event-invite',
          eventId: 'event',
          activityGroupKey: 'event:event',
          createdAt: 130,
        },
        {
          ...inbox,
          id: 'event-new',
          kind: 'event-update',
          eventId: 'event',
          activityGroupKey: 'event:event',
          createdAt: 170,
        },
      ],
    },
    180,
  );
  assert.deepEqual(
    rows.map((row) => row.key),
    ['event:event', night],
  );
  assert.equal(rows[0].items.length, 1);
  assert.equal(rows[0].items[0].kind === 'event' && rows[0].items[0].update, 'event-update');
  assert.deepEqual(
    rows[1].items.map((row) => row.kind),
    ['check-in'],
  );
  assert.equal(rows[1].items[0].kind === 'check-in' && rows[1].items[0].active, true);
});
test('friends activity excludes expired live states', () => {
  const rows = socialActivity(
    {
      presence: [checkIn],
      intents: [],
      inbox: [],
    },
    200,
  );
  assert.deepEqual(rows, []);
  // Authorized historical inbox entries remain history and never claim current presence.
  const history = socialActivity({ presence: [checkIn], intents: [], inbox: [inbox] }, 200);
  assert.equal(history[0].items[0].kind === 'check-in' && history[0].items[0].active, false);
});

test('Activity includes shared visits while addressed updates remain in Inbox', async () => {
  const { publishedActivity } = await import('../src/lib/social-activity');
  const rows = publishedActivity(
    {
      presence: [checkIn],
      inbox: [
        inbox,
        ...[
          'event-invite',
          'event-response',
          'event-reminder',
          'event-update',
          'friend-accepted',
        ].map((kind) => ({ ...inbox, id: kind, kind, eventId: 'event', activityGroupKey: kind })),
      ],
    },
    180,
  );
  assert.equal(rows.length, 1);
  assert.ok(rows.every((row) => row.items.every((item) => item.kind === 'check-in')));
  assert.equal(rows[0].items.length, 1);
});
test('friends activity is bounded and never collapses unrelated evenings', () => {
  const rows = socialActivity(
    {
      presence: [],
      intents: [],
      inbox: Array.from({ length: 70 }, (_, index) => ({
        ...inbox,
        id: String(index),
        activityGroupKey: `night:alice:${index}`,
        activityAt: index,
      })),
    },
    200,
  );
  assert.equal(rows.length, 50);
  assert.equal(rows[0].at, 69);
  assert.equal(rows[49].at, 20);
});
test('the friends feed shows one row per person with their newest update', async () => {
  const { friendRows } = await import('../src/lib/social-activity');
  const rows = friendRows(
    socialActivity(
      {
        presence: [checkIn],
        intents: [],
        inbox: [
          inbox,
          {
            ...inbox,
            id: 'event-new',
            kind: 'event-invite',
            eventId: 'event',
            activityGroupKey: 'event:event',
            createdAt: 170,
          },
          {
            ...inbox,
            id: 'bob',
            actorId: 'bob',
            displayName: 'Bob',
            activityGroupKey: 'night:bob:100:200',
            activityAt: 150,
          },
        ],
      },
      180,
    ),
  );
  assert.deepEqual(
    rows.map((row) => [row.displayName, row.latest.kind, row.earlier]),
    [
      ['Alice', 'event', 1],
      ['Bob', 'check-in', 0],
    ],
  );
});
