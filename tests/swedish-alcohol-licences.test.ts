import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validSwedishAlcoholLicences,
  validSwedishAlcoholReview,
  type SwedishAlcoholLicenceReference,
} from '../src/lib/swedish-alcohol-licences';
import { bundledCatalogue } from '../src/lib/catalogue';
import { clientCatalogue } from '../src/lib/client-catalogue';

const reference: SwedishAlcoholLicenceReference = {
  id: '80519',
  source: 'https://catalog.goteborg.se/store/6/resource/49543',
  permitNumber: '34805530',
  registeredName: 'Restaurang Tyrolen',
  registeredAddress: 'ÖRGRYTEVÄGEN 5',
  municipalityCode: '1480',
  checkedAt: '2026-10-21T15:00:00Z',
  registerUpdatedAt: '2026-10-21T04:11:07Z',
  permitType: 'permanent',
  audience: 'public',
  permittedDrinks: 'Starköl, vin och spritdrycker',
  scope: 'venue',
  matchBasis: 'reviewed',
};

test('Swedish register references and explicit licensing gaps survive offline restoration', () => {
  const reviews = [
    { status: 'folk-beer-only', notes: 'Operator menu confirms 3.5%; notification not located.' },
    { status: 'unverified', notes: 'Operator confirms beer; no matching register entry found.' },
  ].map((review) => ({
    ...review,
    checkedAt: reference.checkedAt,
    sources: ['https://catalog.goteborg.se/store/6/resource/49543'],
  }));
  const venues = [
    {
      ...bundledCatalogue.venues[0],
      id: 'swedish-permit',
      city: 'gothenburg',
      swedishAlcoholLicences: [reference],
    },
    ...reviews.map((review, i) => ({
      ...bundledCatalogue.venues[0],
      id: `swedish-review-${i}`,
      city: 'gothenburg',
      swedishAlcoholReview: review,
    })),
  ];
  const restored = clientCatalogue(
    JSON.parse(JSON.stringify(clientCatalogue({ ...bundledCatalogue, venues } as never))),
  );
  assert.deepEqual(restored.venues[0].swedishAlcoholLicences, [reference]);
  assert.deepEqual(
    restored.venues.slice(1).map((venue) => venue.swedishAlcoholReview),
    reviews,
  );
  assert.equal('validUntil' in restored.venues[0].swedishAlcoholLicences![0], false);
});

test('Swedish metadata rejects invented permission, forged sources and contradictory status', () => {
  for (const invalid of [
    null,
    {},
    [reference, reference],
    [{ ...reference, permitNumber: 34805530 }],
    [{ ...reference, permitNumber: '80519' }],
    [{ ...reference, source: 'https://catalog.goteborg.se.evil.example/store/6/resource/49543' }],
    [{ ...reference, municipalityCode: '0301' }],
    [{ ...reference, checkedAt: 'not-a-date' }],
    [{ ...reference, checkedAt: '2026-10-20T00:00:00Z' }],
    [{ ...reference, permitType: 'temporary' }],
    [{ ...reference, audience: 'assumed-public' }],
    [{ ...reference, permittedDrinks: '' }],
    [{ ...reference, supportingSources: ['https://user:secret@example.com/'] }],
  ]) {
    assert.equal(validSwedishAlcoholLicences(invalid), false);
    assert.throws(
      () =>
        clientCatalogue({
          ...bundledCatalogue,
          venues: [
            {
              ...bundledCatalogue.venues[0],
              city: 'gothenburg',
              swedishAlcoholLicences: invalid as never,
            },
          ],
        }),
      /Invalid catalogue venue/,
    );
  }
  const review = {
    status: 'unverified',
    checkedAt: reference.checkedAt,
    sources: [reference.source],
    notes: 'Not found.',
  };
  assert.equal(validSwedishAlcoholReview({ ...review, status: 'unlicensed' }), false);
  assert.equal(validSwedishAlcoholReview({ ...review, sources: [] }), false);
  assert.equal(validSwedishAlcoholReview({ ...review, sources: ['javascript:alert(1)'] }), false);
  for (const venue of [
    { ...bundledCatalogue.venues[0], city: 'oslo', swedishAlcoholLicences: [reference] },
    {
      ...bundledCatalogue.venues[0],
      city: 'gothenburg',
      swedishAlcoholLicences: [reference],
      swedishAlcoholReview: review,
    },
  ])
    assert.throws(
      () => clientCatalogue({ ...bundledCatalogue, venues: [venue] } as never),
      /Invalid catalogue venue/,
    );
  assert.equal(validSwedishAlcoholLicences([{ ...reference, permitNumber: undefined }]), true);
  assert.equal(validSwedishAlcoholLicences(undefined), true);
  assert.equal(validSwedishAlcoholReview(undefined), true);
});

test('Swedish catalogue distinguishes register scope, folköl and unresolved evidence', () => {
  const venues = bundledCatalogue.venues.filter((venue) => venue.city === 'gothenburg');
  assert.ok(venues.length > 1000);
  for (const venue of venues) {
    assert.equal(validSwedishAlcoholLicences(venue.swedishAlcoholLicences), true, venue.id);
    assert.equal(validSwedishAlcoholReview(venue.swedishAlcoholReview), true, venue.id);
    assert.ok(!!venue.swedishAlcoholLicences?.length !== !!venue.swedishAlcoholReview, venue.id);
    for (const record of venue.swedishAlcoholLicences || []) {
      assert.equal('validUntil' in record, false, venue.id);
      if (record.audience === 'closed-society') {
        assert.ok(venue.access && !['public', 'unknown'].includes(venue.access.type), venue.id);
      }
    }
  }
  assert.ok(
    venues.some((venue) =>
      venue.swedishAlcoholLicences?.some((record) => record.scope === 'premises'),
    ),
  );
  assert.ok(venues.some((venue) => venue.swedishAlcoholReview?.status === 'folk-beer-only'));
  assert.ok(venues.some((venue) => venue.swedishAlcoholReview?.status === 'unverified'));
  const ids = new Set(venues.map((venue) => venue.id));
  assert.equal(ids.has('gothenburg-osm-node-2824868301'), false, 'Former Burgersson is removed');
  assert.equal(ids.has('gothenburg-permit-34800026'), true, 'Current Barleys remains');
});
