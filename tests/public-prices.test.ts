import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  publicationDate,
  guideReference,
  publicOffer,
  publicPlannedBeer,
  publicSavedPlan,
} from '../src/lib/public-prices';
import { validOperation } from '../convex/queueState';
import { database } from './convex-fixture';
import type { Offer, PlannedBeer } from '../src/lib/domain';
import { routeFixture } from './route-fixture';

test('evidence timestamps retain their source calendar day without accepting malformed dates', () => {
  assert.equal(publicationDate('2026-05-19T19:02:47.331Z'), '2026-05-19');
  assert.equal(publicationDate('2026-05-19T00:02:47+02:00'), '2026-05-19');
  for (const value of ['2026-02-30T19:02:47Z', '2026-05-19T25:00:00Z', '2026-05-19garbage'])
    assert.equal(publicationDate(value), undefined);
});

const offer: Offer = {
  id: 'old',
  beer: 'Pils',
  price: 99,
  ml: 500,
  condition: 'Regular',
  checkedAt: '2026-10-16',
  source: 'https://old-import.example/bar',
  sourceKind: 'guide',
};

test('guide labels use evidence dates and never the retrieval date', () => {
  const guide = { ...offer, sourcePublishedAt: '2026-06-01', checkedAt: '2026-10-21' };
  assert.deepEqual(guideReference(guide), {
    source: guide.source,
    date: '2026-06-01',
    observed: false,
  });
  assert.equal(guideReference({ ...guide, sourceObservedAt: '2026-05-29' })?.date, '2026-05-29');
  assert.equal(guideReference({ ...guide, sourceObservedAt: '2026-05-29' })?.observed, true);
  assert.equal(guideReference(offer), undefined, 'Retrieval alone cannot date a guide');
  assert.equal(guideReference({ ...guide, sourceKind: 'menu' }), undefined);
  assert.equal(guideReference({ ...guide, source: 'javascript:alert(1)' }), undefined);
  assert.equal(
    guideReference({ ...offer, sourceDateUnknown: true })?.date,
    undefined,
    'An undated source remains explicitly undated',
  );
});
test('imported observations retain their facts without borrowing menu verification or source links', () => {
  const published = publicOffer(offer);
  assert.equal(published.price, 99);
  assert.equal(published.ml, 500);
  assert.equal(published.checkedAt, offer.checkedAt);
  assert.equal(published.sourceKind, 'imported');
  assert.equal('source' in published, false);
  assert.equal(offer.source, 'https://old-import.example/bar');
  const official = publicOffer({
    ...offer,
    sourceKind: 'menu',
    source: 'https://venue.example/menu.pdf',
  });
  assert.equal(official.sourceKind, 'menu');
  assert.equal(official.source, 'https://venue.example/menu.pdf');
  for (const source of [
    undefined,
    'https://private.ts.net/proof.png',
    'https://gaute.beer/venue/one',
    'javascript:alert(1)',
  ])
    assert.equal(publicOffer({ ...offer, sourceKind: 'menu', source }).sourceKind, 'imported');
});
test('dated menu photographs retain source dates through repeated catalogue projections', () => {
  const photo = publicOffer({
    ...offer,
    sourceKind: 'menu',
    source: 'https://venue.example/bar-photo.jpg',
    sourceObservedAt: '2025-08-09',
    sourcePublishedAt: '2025-08-10',
    condition: 'Historical bar photograph; current price unconfirmed',
  });
  assert.equal(photo.sourceObservedAt, '2025-08-09');
  assert.equal(photo.sourcePublishedAt, '2025-08-10');
  assert.deepEqual(publicOffer(photo), photo);
  assert.equal(guideReference(photo), undefined, 'An operator photograph remains menu evidence');
  assert.equal(
    publicOffer({ ...photo, source: 'https://private.ts.net/photo.jpg' }).sourceObservedAt,
    undefined,
  );
});
test('queues accept source-less imported beers while rejecting malformed optional metadata', () => {
  const item = {
    id: 'beer',
    venueId: 'bar',
    venue: 'Bar',
    beer: 'Pils',
    price: 99,
    ml: 500,
    condition: 'Regular',
    note: 'Meet outside',
    done: false,
    addedAt: '2026-10-16',
    rank: 0,
  };
  const operation = { id: 'add', itemId: 'beer', type: 'add', item };
  assert.equal(validOperation(operation), true);
  assert.equal(validOperation({ ...operation, item: { ...item, source: null } }), false);
  assert.equal(validOperation({ ...operation, item: { ...item, sourceKind: 'verified' } }), false);
  const prior: PlannedBeer = { ...item, source: offer.source };
  const projected = publicPlannedBeer(prior);
  assert.equal(projected.note, prior.note);
  assert.equal(projected.sourceKind, 'imported');
  assert.equal('source' in projected, false);
  assert.equal(prior.source, offer.source);
});
test('dated local-guide reports retain their classification and date through plans and shared queues', async () => {
  const guide: Offer = {
    ...offer,
    source: 'https://local-guide.example/pub-prices',
    sourcePublishedAt: '2026-08-17',
  };
  const projected = publicOffer(guide);
  assert.equal(projected.sourceKind, 'guide');
  assert.equal(projected.sourcePublishedAt, '2026-08-17');
  assert.equal(projected.source, guide.source);
  const item: PlannedBeer = {
    ...guide,
    id: 'guide-plan',
    venueId: 'bar',
    venue: 'Bar',
    done: false,
    note: '',
    addedAt: '2026-10-17',
  };
  const planned = publicPlannedBeer(item);
  assert.equal(planned.sourceKind, 'guide');
  assert.equal(planned.sourcePublishedAt, '2026-08-17');
  assert.equal(
    validOperation({
      id: 'add-guide',
      itemId: item.id,
      type: 'add',
      item: { ...planned, rank: 0 },
    }),
    true,
  );
  const { queue, close } = database();
  try {
    const group = await queue.create();
    const snapshot = await queue.apply(
      group.token,
      [{ id: 'add-guide', itemId: item.id, type: 'add', item: { ...planned, rank: 0 } }],
      { memberToken: group.memberToken },
    );
    assert.equal(
      snapshot?.items[0].sourcePublishedAt,
      '2026-08-17',
      'Shared group snapshots retain the reported date',
    );
    assert.equal(publicPlannedBeer(snapshot!.items[0]).sourceKind, 'guide');
  } finally {
    close();
  }
  for (const sourcePublishedAt of ['2026-02-30', 'yesterday', '2026-08-17<script>']) {
    const invalid = publicOffer({ ...guide, sourcePublishedAt });
    assert.equal(invalid.sourceKind, 'imported');
    assert.equal(invalid.sourcePublishedAt, undefined);
    assert.equal(
      validOperation({
        id: 'add-guide',
        itemId: item.id,
        type: 'add',
        item: { ...planned, sourcePublishedAt, rank: 0 },
      }),
      false,
    );
  }
  assert.deepEqual(
    publicOffer(projected),
    projected,
    'Repeated catalogue projections must preserve dated guide observations',
  );
  const visited = publicOffer({
    ...guide,
    sourcePublishedAt: undefined,
    sourceObservedAt: '2025-08-30',
  });
  assert.equal(visited.sourceKind, 'guide');
  assert.equal(visited.sourceObservedAt, '2025-08-30');
  assert.equal(visited.sourcePublishedAt, undefined, 'A visit date is not a publication date');
});
test('saved route projection removes inherited source metadata without changing stored observations', () => {
  const plan = {
    ...routeFixture(),
    stops: [
      {
        venue: {
          id: 'bar',
          name: 'Bar',
          address: 'Oslo',
          latitude: 59.91,
          longitude: 10.75,
          offers: [offer],
          reviewNotes: 'Imported notes',
          evidenceUrl: 'https://private.ts.net/evidence',
        },
        offer,
      },
    ],
    requestedStops: 1,
  };
  const projected = publicSavedPlan(plan) as typeof plan;
  assert.equal(projected.stops[0].offer.sourceKind, 'imported');
  assert.equal(projected.stops[0].offer.source, undefined);
  assert.equal(projected.stops[0].venue.reviewNotes, undefined);
  assert.equal(projected.stops[0].venue.evidenceUrl, undefined);
  assert.deepEqual(projected.stops[0].venue.offers, []);
  assert.equal(projected.stops[0].offer.price, 99);
  assert.equal(plan.stops[0].offer.source, offer.source);
  assert.equal(plan.stops[0].venue.offers.length, 1);
});
