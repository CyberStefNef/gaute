import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalBeerCatalogue } from '../src/lib/beers';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { cheapest, type Catalogue, type Venue } from '../src/lib/domain';
import { visibleVenue } from '../src/lib/venue-access';
import {
  VENUE_PRIMARY_TYPES,
  validVenueClassification,
  venueClassificationPriority,
  type VenueClassification,
} from '../src/lib/venue-classification';

const classification = (primaryType: VenueClassification['primaryType']): VenueClassification => ({
  primaryType,
  activities: [],
  confidence: 'high',
  sources: ['https://venue.example/about'],
  checkedAt: '2026-10-21T12:00:00Z',
  notes: 'The operator describes the venue and its activities at this address.',
});
const venue: Venue = {
  id: 'classification-fixture',
  city: 'gothenburg',
  name: 'Example venue',
  address: 'Göteborg',
  latitude: 57.7,
  longitude: 11.97,
  offers: [
    {
      id: 'beer',
      beer: 'Lager',
      price: 65,
      ml: 400,
      checkedAt: '2026-10-20',
      condition: 'Regular price',
      sourceKind: 'menu',
    },
  ],
};
const response = (venueClassification?: VenueClassification): Catalogue => ({
  fetchedAt: '2026-10-21T12:00:00Z',
  source: 'Classification review',
  venues: [{ ...venue, ...(venueClassification ? { venueClassification } : {}) }],
});

test('all classification types survive catalogue normalization, download and offline restoration', () => {
  for (const type of VENUE_PRIMARY_TYPES) {
    const evidence = classification(type);
    const input = response(evidence);
    const before = structuredClone(input);
    const published = canonicalBeerCatalogue(input);
    const downloaded = clientCatalogue(JSON.parse(JSON.stringify(published)));
    const restored = clientCatalogue(JSON.parse(JSON.stringify(downloaded)));
    assert.deepEqual(restored.venues[0].venueClassification, evidence);
    assert.deepEqual(input, before, 'Metadata normalization must not mutate research evidence');
    assert.equal(restored.venues[0].offers[0].currency, 'SEK');
  }
});

test('older records and provisional bar candidates remain unclassified and visible', () => {
  assert.equal(validVenueClassification(undefined), true);
  assert.equal(clientCatalogue(response()).venues[0].venueClassification, undefined);
  const provisional: VenueClassification = {
    ...classification('unknown'),
    sources: [],
    confidence: 'low',
    candidateType: 'bar',
    notes: 'The name suggests a bar; operator identity and activities still need verification.',
  };
  const restored = clientCatalogue(JSON.parse(JSON.stringify(response(provisional)))).venues[0];
  assert.deepEqual(restored.venueClassification, provisional);
  assert.equal(venueClassificationPriority(provisional), venueClassificationPriority());
  assert.equal(visibleVenue(restored), true);
});

test('bar research precedes food venues, including evidenced hotel and activity bars', () => {
  const entries = [
    classification('event-venue'),
    classification('restaurant'),
    { ...classification('hotel'), activities: ['hotel', 'bar'] as const },
    { ...classification('activity-venue'), activities: ['entertainment', 'bar'] as const },
    { ...classification('restaurant-bar'), activities: ['bar', 'dining', 'weddings'] as const },
    classification('bar'),
  ].map((entry) => ({ ...entry, activities: [...entry.activities] }));
  const sorted = [...entries].sort(
    (left, right) => venueClassificationPriority(left) - venueClassificationPriority(right),
  );
  assert.deepEqual(
    sorted.map((entry) => entry.primaryType),
    ['bar', 'restaurant-bar', 'hotel', 'activity-venue', 'restaurant', 'event-venue'],
  );
  assert.equal(
    venueClassificationPriority(entries[4]),
    venueClassificationPriority(classification('restaurant-bar')),
    'Offering weddings does not demote a restaurant bar',
  );
});

test('classification never establishes restricted access or changes comparable beer prices', () => {
  const date = new Date('2026-10-21T18:00:00Z');
  for (const primaryType of ['event-venue', 'institution', 'hotel', 'unknown'] as const) {
    const reviewed = { ...venue, venueClassification: classification(primaryType) };
    assert.equal(visibleVenue(reviewed), true);
    assert.equal(cheapest(reviewed, date)?.price, 65);
  }
  const restricted: Venue = {
    ...venue,
    venueClassification: classification('bar'),
    access: {
      type: 'members-and-guests',
      source: 'https://venue.example/access',
      checkedAt: '2026-10-21T12:00:00Z',
      notes: 'The operator requires membership or a member host.',
    },
  };
  assert.equal(visibleVenue(restricted), false);
  assert.equal(cheapest(restricted, date), undefined);
  assert.equal(venueClassificationPriority(restricted.venueClassification), 0);
});

test('a function bar does not promote a wedding hall or institution above ordinary restaurants', () => {
  const restaurantPriority = venueClassificationPriority(classification('restaurant'));
  for (const primaryType of ['event-venue', 'institution'] as const) {
    const functionVenue: VenueClassification = {
      ...classification(primaryType),
      activities: ['bar', 'weddings', 'private-events'],
      notes:
        'The venue offers a bar for booked private functions; no standalone public bar is documented.',
    };
    assert.equal(
      venueClassificationPriority(functionVenue),
      venueClassificationPriority(classification(primaryType)),
      'A booked function bar retains its event or institution research priority',
    );
    assert.ok(venueClassificationPriority(functionVenue) > restaurantPriority);
  }
});

test('invalid classification evidence is rejected before downloaded or cached data is accepted', () => {
  const valid = classification('bar');
  const malformed = [
    null,
    [],
    {},
    { ...valid, primaryType: 'pub' },
    { ...valid, primaryType: '__proto__' },
    { ...valid, activities: 'bar' },
    { ...valid, activities: ['bar', 'pub'] },
    { ...valid, activities: ['bar', 'bar'] },
    { ...valid, confidence: 'certain' },
    { ...valid, sources: [] },
    { ...valid, sources: null },
    { ...valid, sources: ['javascript:alert(1)'] },
    { ...valid, sources: ['https://user:secret@venue.example/about'] },
    { ...valid, sources: ['https://venue.example/about', 'https://venue.example/about'] },
    { ...valid, source: 'https://other.example/about' },
    { ...valid, checkedAt: 'tomorrow' },
    { ...valid, checkedAt: '2026-02-31T12:00:00Z' },
    { ...valid, checkedAt: '2026-10-21T24:00:00Z' },
    { ...valid, checkedAt: '2026-10-21T12:00:00' },
    { ...valid, notes: '   ' },
    { ...valid, candidateType: 'restaurant' },
    { ...classification('unknown'), candidateType: 'unknown' },
    { ...classification('unknown'), sources: [], activities: ['bar'] },
  ];
  for (const value of malformed) {
    assert.equal(validVenueClassification(value), false, JSON.stringify(value));
    assert.throws(
      () => clientCatalogue({ ...response(), venues: [{ ...venue, venueClassification: value }] }),
      /Invalid catalogue venue/,
    );
  }
  assert.equal(validVenueClassification({ ...valid, source: valid.sources[0] }), true);
  assert.equal(
    validVenueClassification({ ...valid, checkedAt: '2026-10-21T14:00:00.123456+02:00' }),
    true,
  );
  assert.equal(venueClassificationPriority(null as never), 10);
});
