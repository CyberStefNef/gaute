import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

// Synthetic friends for the isolated review backend. It refuses other origins and
// keeps their sessions under ignored output/private. Device steps stay in the UI.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { origin } = JSON.parse(readFileSync(path.join(root, 'output/application-preview.json')));
if (new URL(origin).hostname !== 'localhost') throw Error('Use the isolated review backend.');
const stateFile = path.join(root, 'output/private/review-seed.json');
const reference = (name) => makeFunctionReference(name);

function device(saved = []) {
  const cookies = new Map(saved);
  return {
    saved: () => [...cookies],
    async request(endpoint, body) {
      const response = await fetch(`${origin}/convex-http/api/auth${endpoint}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
      });
      for (const header of response.headers.getSetCookie()) {
        const [key, value] = header.split(';')[0].split(/=(.*)/s);
        if (value) cookies.set(key, value);
        else cookies.delete(key);
      }
      return response.json();
    },
    async client() {
      const { token } = await this.request('/convex/token');
      const client = new ConvexHttpClient(origin, { logger: false });
      client.setAuth(token);
      return client;
    },
  };
}

const names = ['Maja Test', 'Jonas Test', 'Linnea Andersen-Kristoffersen Test'];
const command = process.argv[2];
if (command === 'friends') {
  const people = [];
  for (const name of names) {
    const person = device();
    await person.request('/sign-in/anonymous', {});
    const client = await person.client();
    await client.mutation(reference('people:ensure'), {});
    await client.mutation(reference('people:setName'), { displayName: name });
    const invite = await client.mutation(reference('social:createFriendInvite'), {});
    people.push({ name, cookies: person.saved() });
    console.log(`gaute-dev:///friend-invite?claim=${invite.inviteId}.${invite.token}`);
  }
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(people), { mode: 0o600 });
} else if (command === 'activity') {
  const venueIds = JSON.parse(readFileSync(path.join(root, 'output/synthetic-catalogue.json')))
    .venues.filter((venue) => venue.city === 'oslo' || /Oslo/.test(venue.address ?? ''))
    .slice(0, 3)
    .map((venue) => venue.id);
  const people = JSON.parse(readFileSync(stateFile));
  for (const [index, row] of people.entries()) {
    const client = await device(row.cookies).client();
    const ghost = await client.query(reference('social:ghost'), {});
    const occurredAt = Date.now();
    const common = { occurredAt, timeZone: 'Europe/Oslo', privacyRevision: ghost.privacyRevision };
    if (index < 2)
      await client.mutation(reference('social:checkIn'), {
        ...common,
        operationId: `review-check-in-${index}`,
        venueId: venueIds[index],
        audience: 'friends',
      });
    else
      await client.mutation(reference('social:setIntent'), {
        ...common,
        operationId: 'review-available',
        kind: 'available',
        ghostExceptionConfirmed: false,
      });
    if (index === 0) {
      const friends = await client.query(reference('social:friends'), {});
      const me = friends[0]?.personId ?? friends[0]?.id;
      const date = new Date(occurredAt + 2 * 86_400_000).toISOString().slice(0, 10);
      await client.mutation(reference('events:create'), {
        operationId: 'review-plan',
        title: 'Friday beers at the fjord',
        note: 'Bring a jacket',
        when: { kind: 'date', date, timeZone: 'Europe/Oslo' },
        invitees: [me],
        ghostExceptionConfirmed: false,
      });
    }
  }
  console.log('Seeded activity.');
} else if (command === 'group') {
  const people = JSON.parse(readFileSync(stateFile));
  const owner = await device(people[0].cookies).client();
  const group = await owner.mutation(reference('groupPrivacy:create'), { name: 'Maja Test' });
  for (const row of people.slice(1)) {
    const client = await device(row.cookies).client();
    const { privacyRevision } = await client.query(reference('social:ghost'), {});
    await client.mutation(reference('groupPrivacy:perform'), {
      token: group.token,
      method: 'member',
      input: { name: row.name },
      privacyRevision,
      timeZone: 'Europe/Oslo',
    });
  }
  console.log(`gaute-dev:///join?session=${group.token}`);
} else if (command === 'evenings') {
  // Maja visits three bars tonight (a friends-visible evening and a private
  // record), then opens a new group evening to friends.
  const venueIds = JSON.parse(readFileSync(path.join(root, 'output/synthetic-catalogue.json')))
    .venues.filter((venue) => venue.city === 'oslo' || /Oslo/.test(venue.address ?? ''))
    .slice(0, 3)
    .map((venue) => venue.id);
  const people = JSON.parse(readFileSync(stateFile));
  const owner = await device(people[0].cookies).client();
  const { privacyRevision } = await owner.query(reference('social:ghost'), {});
  for (const [index, venueId] of venueIds.entries())
    await owner.mutation(reference('social:checkIn'), {
      operationId: `review-evening-${index}`,
      venueId,
      occurredAt: Date.now() - (venueIds.length - index) * 40 * 60_000,
      timeZone: 'Europe/Oslo',
      audience: 'friends',
      privacyRevision,
    });
  const group = await owner.mutation(reference('groupPrivacy:create'), {
    name: 'Maja Test',
    timeZone: 'Europe/Oslo',
  });
  await owner.mutation(reference('openEvenings:setVisibility'), {
    token: group.token,
    memberToken: group.memberToken,
    visibility: 'friends',
    city: 'oslo',
  });
  console.log('Seeded evenings.');
} else throw Error('Use: friends, activity, group or evenings');
