import assert from 'node:assert/strict';
import test from 'node:test';
import type { Venue } from '../src/lib/domain';
import { exploredByCity, nearestUntried, untriedRows, visitedSet } from '../src/lib/explored';
import { socialMapPoints } from '../src/lib/social-map-data';

const venue = (
  id: string,
  city: Venue['city'] | undefined,
  latitude: number | null = 59.91,
  longitude: number | null = 10.75,
): Venue => ({ id, name: id.toUpperCase(), address: '', city, latitude, longitude, offers: [] });

const venues = [
  venue('oslo:a', 'oslo', 59.91, 10.75),
  venue('oslo:b', 'oslo', 59.912, 10.75),
  venue('oslo:c', 'oslo', 59.95, 10.75),
  venue('oslo:unplaced', 'oslo', null, null),
  venue('bergen:a', 'bergen', 60.39, 5.32),
  venue('nowhere', undefined, 59.93, 10.75),
];

test('explored counts each city’s bars tried, without cities never visited', () => {
  const visited = visitedSet(['oslo:a', 'nowhere', 'gone:venue']);
  assert.deepEqual(exploredByCity(visited, venues), [{ city: 'oslo', visited: 1, total: 4 }]);
  assert.deepEqual(exploredByCity(new Set(), venues), []);
  assert.deepEqual(exploredByCity(visitedSet(['bergen:a', 'oslo:a']), venues), [
    { city: 'bergen', visited: 1, total: 1 },
    { city: 'oslo', visited: 1, total: 4 },
  ]);
});

test('the nearest untried bar is placed, not visited and within walking distance', () => {
  const visited = visitedSet(['oslo:a']);
  assert.equal(
    nearestUntried(venues, visited, { latitude: 59.91, longitude: 10.75 })?.venue.id,
    'oslo:b',
  );
  assert.equal(
    nearestUntried(venues, visitedSet(['oslo:a', 'oslo:b', 'oslo:c']), {
      latitude: 59.91,
      longitude: 10.75,
    })?.venue.id,
    'nowhere',
    'a bar without a city still counts as nearby',
  );
  assert.equal(
    nearestUntried(venues, visited, { latitude: 63.43, longitude: 10.39 }),
    null,
    'nothing within 5 km',
  );
});

test('untried bars become muted map points next to visited ones', () => {
  const visited = visitedSet(['oslo:a']);
  const points = socialMapPoints(
    [
      ...untriedRows(venues, visited),
      { venueId: 'oslo:a', venueName: null, kind: 'visit' as const },
    ],
    venues,
  );
  assert.deepEqual(
    points.map((point) => [point.venueId, point.kind]),
    [
      ['oslo:b', 'untried'],
      ['oslo:c', 'untried'],
      ['bergen:a', 'untried'],
      ['nowhere', 'untried'],
      ['oslo:a', 'visit'],
    ],
    'unplaced bars are left off the map',
  );
});
