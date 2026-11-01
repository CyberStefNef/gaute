import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';

test('shared plans accept a server-published city without a Convex code city-list update', async () => {
  const { queue, close } = database();
  try {
    const group = await queue.create('New city');
    const item = {
      id: 'new-city-beer',
      venueId: 'helsingborg-pub',
      city: 'helsingborg',
      currency: 'SEK',
      venue: 'Published pub',
      beer: 'Pils',
      price: 59,
      ml: 500,
      done: false,
      note: '',
      condition: 'Regular menu price',
      addedAt: '2026-10-22',
      rank: 0,
    };
    await queue.apply(group.token, [{ id: 'add', itemId: item.id, type: 'add', item }], group);
    const snapshot = await queue.get(group.token, group);
    assert.equal(snapshot.items[0].city, 'helsingborg');
    assert.equal(snapshot.items[0].currency, 'SEK');
    for (const city of ['__proto__', 'Uppercase', 'unknown/city', 'overview'])
      await assert.rejects(
        queue.apply(
          group.token,
          [{ id: 'invalid-' + city, itemId: item.id, type: 'add', item: { ...item, city } }],
          group,
        ),
      );
  } finally {
    close();
  }
});

test('data-only venue renames update new check-ins and invitations without rewriting their history', async () => {
  const { queue, t, seedVenue } = database();
  const venueId = await seedVenue('helsingborg-pub', 'Original published name');
  const host = await queue.create('Host');
  const friend = await queue.member(host.token, { name: 'Friend' });
  const auth = { memberToken: host.memberToken };
  const other = { memberToken: friend.memberToken };
  const first = await queue.presence(
    host.token,
    { scope: 'member', venueId: 'helsingborg-pub' },
    auth,
  );
  const checkedInAt = first.metadata.members.find(
    (member) => member.id === host.memberId,
  )!.checkedInAt;
  await t.run((ctx) => ctx.db.patch(venueId, { name: 'Renamed published pub' }));
  const corrected = await queue.presence(
    host.token,
    { scope: 'member', venueId: 'helsingborg-pub' },
    auth,
  );
  const member = corrected.metadata.members.find((member) => member.id === host.memberId)!;
  assert.equal(member.checkedInVenueName, 'Renamed published pub');
  assert.equal(member.checkedInAt, checkedInAt, 'A name correction is not another arrival');
  let history = (await queue.get(host.token, other)).metadata.notifications!;
  assert.equal(history.length, 1);
  assert.equal(history[0].venueName, 'Original published name');
  await t.run((ctx) => ctx.db.patch(venueId, { name: 'Latest published name' }));
  await queue.comeHere(host.token, auth);
  history = (await queue.get(host.token, other)).metadata.notifications!;
  assert.equal(
    history.find((event) => event.kind === 'come-here')!.venueName,
    'Latest published name',
  );
  assert.equal(
    history.find((event) => event.kind === 'check-in')!.venueName,
    'Original published name',
  );
});

test('a new journey uses the published venue name and removed directory venues stop accepting new check-ins', async () => {
  const { queue, t, seedVenue } = database();
  const venueId = await seedVenue('helsingborg-pub', 'Current published name');
  const host = await queue.create('Host');
  const auth = { memberToken: host.memberToken };
  const item = {
    id: 'new-city-stop',
    venueId: 'helsingborg-pub',
    city: 'helsingborg',
    currency: 'SEK',
    venue: 'Old plan snapshot name',
    beer: 'Pils',
    price: 59,
    ml: 500,
    done: false,
    note: '',
    condition: 'Regular menu price',
    addedAt: '2026-10-22',
    rank: 0,
  };
  await queue.apply(host.token, [{ id: 'add', itemId: item.id, type: 'add', item }], auth);
  const journey = await queue.presence(
    host.token,
    { scope: 'journey', action: 'travel', venueId: item.venueId, etaMinutes: 10 },
    auth,
  );
  assert.equal(journey.metadata.travel?.venueName, 'Current published name');
  assert.equal(journey.items[0].venue, 'Old plan snapshot name', 'Saved history remains intact');
  await t.run((ctx) => ctx.db.delete(venueId));
  const next = await queue.create('New group');
  await assert.rejects(
    queue.presence(
      next.token,
      { scope: 'member', venueId: 'helsingborg-pub' },
      { memberToken: next.memberToken },
    ),
    { status: 400 },
  );
});

test('saved routes retain future-city assignments through the backend and reject malformed city metadata', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const auth = { memberToken: host.memberToken };
  const start = {
    id: 'helsingborg-start',
    name: 'Start',
    city: 'helsingborg',
    latitude: 56.04,
    longitude: 12.69,
  };
  const end = { ...start, id: 'helsingborg-end', name: 'End', latitude: 56.05, longitude: 12.7 };
  const walk = {
    distance: 100,
    duration: 60,
    coordinates: [
      [12.69, 56.04],
      [12.7, 56.05],
    ],
  };
  const plan = {
    start,
    end,
    stops: [
      {
        venue: { ...start, id: 'helsingborg-pub', name: 'Future pub', address: 'Main street' },
        offer: {
          id: 'future-price',
          beer: 'Pils',
          price: 59,
          ml: 500,
          currency: 'SEK',
          condition: 'Regular menu price',
        },
      },
    ],
    walk,
    direct: walk,
    considered: 1,
    requestedStops: 1,
    maxExtraSeconds: 600,
  };
  await queue.routes(
    host.token,
    { action: 'save', id: 'future-route', name: 'Future city', plan },
    auth,
  );
  const stored = (await queue.get(host.token, auth)).metadata.routes[0].plan;
  assert.equal(stored.start.city, 'helsingborg');
  assert.equal(stored.end.city, 'helsingborg');
  assert.equal(stored.stops[0].venue.city, 'helsingborg');
  assert.equal(stored.stops[0].offer.currency, 'SEK');
  for (const malformed of [
    { ...plan, start: { ...start, city: { id: 'helsingborg' } } },
    { ...plan, end: { ...end, city: 'UPPERCASE' } },
    {
      ...plan,
      stops: [{ ...plan.stops[0], venue: { ...plan.stops[0].venue, city: '__proto__' } }],
    },
  ])
    await assert.rejects(
      queue.routes(
        host.token,
        { action: 'save', id: 'invalid-route', name: 'Invalid', plan: malformed },
        auth,
      ),
      { status: 400 },
    );
});

test('shared EUR plans survive backend storage before German city metadata arrives', async () => {
  const { queue, close } = database();
  try {
    const group = await queue.create('New city');
    const item = {
      id: 'new-city-beer',
      venueId: 'hamburg-pub',
      city: 'hamburg',
      currency: 'EUR',
      venue: 'Published pub',
      beer: 'Pils',
      price: 4.5,
      ml: 500,
      done: false,
      note: '',
      condition: 'Regular menu price',
      addedAt: '2026-10-22',
      rank: 0,
    };
    await queue.apply(group.token, [{ id: 'add', itemId: item.id, type: 'add', item }], group);
    const snapshot = await queue.get(group.token, group);
    assert.equal(snapshot.items[0].city, 'hamburg');
    assert.equal(snapshot.items[0].currency, 'EUR');
    for (const city of ['__proto__', 'Uppercase', 'unknown/city', 'overview'])
      await assert.rejects(
        queue.apply(
          group.token,
          [{ id: 'invalid-' + city, itemId: item.id, type: 'add', item: { ...item, city } }],
          group,
        ),
      );
  } finally {
    close();
  }
});

test('saved EUR routes survive backend storage and reject malformed city metadata', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const auth = { memberToken: host.memberToken };
  const start = {
    id: 'berlin-start',
    name: 'Start',
    city: 'berlin',
    latitude: 56.04,
    longitude: 12.69,
  };
  const end = { ...start, id: 'berlin-end', name: 'End', latitude: 56.05, longitude: 12.7 };
  const walk = {
    distance: 100,
    duration: 60,
    coordinates: [
      [12.69, 56.04],
      [12.7, 56.05],
    ],
  };
  const plan = {
    start,
    end,
    stops: [
      {
        venue: { ...start, id: 'berlin-pub', name: 'Future pub', address: 'Main street' },
        offer: {
          id: 'future-price',
          beer: 'Pils',
          price: 4.5,
          ml: 500,
          currency: 'EUR',
          condition: 'Regular menu price',
        },
      },
    ],
    walk,
    direct: walk,
    considered: 1,
    requestedStops: 1,
    maxExtraSeconds: 600,
  };
  await queue.routes(
    host.token,
    { action: 'save', id: 'future-route', name: 'Future city', plan },
    auth,
  );
  const stored = (await queue.get(host.token, auth)).metadata.routes[0].plan;
  assert.equal(stored.start.city, 'berlin');
  assert.equal(stored.end.city, 'berlin');
  assert.equal(stored.stops[0].venue.city, 'berlin');
  assert.equal(stored.stops[0].offer.currency, 'EUR');
  for (const malformed of [
    { ...plan, start: { ...start, city: { id: 'berlin' } } },
    { ...plan, end: { ...end, city: 'UPPERCASE' } },
    {
      ...plan,
      stops: [{ ...plan.stops[0], venue: { ...plan.stops[0].venue, city: '__proto__' } }],
    },
  ])
    await assert.rejects(
      queue.routes(
        host.token,
        { action: 'save', id: 'invalid-route', name: 'Invalid', plan: malformed },
        auth,
      ),
      { status: 400 },
    );
});
