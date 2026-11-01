import test from 'node:test';
import assert from 'node:assert/strict';
import { socialMapPoints, socialMapFeatures } from '../src/lib/social-map-data';
import type { Venue } from '../src/lib/domain';
const venues: Venue[] = [
  { id: 'one', name: 'One', address: 'Oslo', latitude: 59.9, longitude: 10.7, offers: [] },
  { id: 'invalid', name: 'Invalid', address: '', latitude: 100, longitude: 10.7, offers: [] },
];
test('social map groups only explicitly supplied allowed venue activity and skips unknown positions', () => {
  const points = socialMapPoints(
    [
      { venueId: 'one', venueName: 'One', kind: 'visit' },
      { venueId: 'one', venueName: 'One', kind: 'destination' },
      { venueId: 'invalid', venueName: '', kind: 'visit' },
      { venueId: 'missing', venueName: 'Historical', kind: 'visit' },
      { venueId: null, venueName: null, kind: 'destination' },
    ],
    venues,
  );
  assert.equal(points.length, 1);
  assert.equal(points[0].count, 2);
  assert.equal(points[0].kind, 'mixed');
});
test('personal map retains actual saved visit counts without publishing names, person IDs or private records', () => {
  const features = socialMapFeatures(
    socialMapPoints(
      [{ venueId: 'one', venueName: 'Historical name', kind: 'visit', count: 7 }],
      venues,
    ),
  );
  assert.deepEqual(features.features[0].properties, {
    venueId: 'one',
    name: 'Historical name',
    kind: 'visit',
    count: 7,
  });
  assert.deepEqual(features.features[0].geometry.coordinates, [10.7, 59.9]);
  assert.deepEqual(
    socialMapFeatures([]).features,
    [],
    'withdrawing authorized inputs removes every rendered feature',
  );
});
