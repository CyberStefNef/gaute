import test from 'node:test';
import assert from 'node:assert/strict';
import { validOperation } from '../convex/queueState';
import { parseInput, routeSchema } from '../convex/validation';

const estimate = {
  low: 100,
  high: 140,
  basis: 'Comparable nearby restaurant menus; actual venue price remains unverified.',
  confidence: 'low' as const,
  sources: ['https://www.fellinirestaurant.no/meny/drikkevarer/'],
};
const item = {
  id: 'estimated-beer',
  venueId: 'estimated-bar',
  venue: 'Estimated bar',
  beer: 'Beer (unspecified)',
  price: 120,
  ml: 500,
  condition: 'Estimated price and serving size; ordinary service',
  sourceKind: 'imported',
  priceEstimate: estimate,
  note: '',
  done: false,
  rank: 0,
  addedAt: '2026-10-19',
};
const operation = { id: 'add-estimate', itemId: item.id, type: 'add', item };
const place = { id: 'place', name: 'Place', latitude: 62.47, longitude: 6.15 };
const walk = {
  distance: 100,
  duration: 60,
  coordinates: [
    [6.15, 62.47],
    [6.16, 62.48],
  ],
};
const route = {
  action: 'save',
  id: 'estimate-route',
  name: 'Estimated route',
  plan: {
    start: place,
    end: place,
    stops: [{ venue: place, offer: item }],
    walk,
    direct: walk,
    considered: 1,
    requestedStops: 1,
    maxExtraSeconds: 300,
  },
};

test('shared queues and saved routes retain a valid estimated serving and its uncertainty', () => {
  assert.equal(validOperation(operation), true);
  const parsed = parseInput(routeSchema, route);
  assert.equal(parsed.action, 'save');
  if (parsed.action === 'save') {
    assert.deepEqual(parsed.plan.stops[0].offer.priceEstimate, estimate);
  }
  const { priceEstimate: _, ...observed } = item;
  assert.equal(validOperation({ ...operation, item: observed }), true);
});

test('shared queues and saved routes reject estimates whose point amount or evidence is malformed', () => {
  for (const priceEstimate of [
    null,
    {},
    { ...estimate, low: 125 },
    { ...estimate, high: 110 },
    { ...estimate, low: -1 },
    { ...estimate, high: Infinity },
    { ...estimate, confidence: 'verified' },
    { ...estimate, basis: ' ' },
    { ...estimate, sources: [] },
    { ...estimate, sources: ['https://private.ts.net/menu'] },
    { ...estimate, sources: ['https://user:password@venue.example/menu'] },
  ]) {
    assert.equal(validOperation({ ...operation, item: { ...item, priceEstimate } }), false);
    assert.throws(() =>
      parseInput(routeSchema, {
        ...route,
        plan: { ...route.plan, stops: [{ venue: place, offer: { ...item, priceEstimate } }] },
      }),
    );
  }
});
