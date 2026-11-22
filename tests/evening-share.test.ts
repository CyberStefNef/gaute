import test from 'node:test';
import assert from 'node:assert/strict';
import type { Venue } from '../src/lib/domain';
import { eveningShareText, googleWalkingUrl, MAX_SHARED_STOPS } from '../src/lib/evening-share';

const venue = (index: number, extra: Partial<Venue> = {}): Venue => ({
  id: 'oslo-fixture-' + index,
  city: 'oslo',
  name: 'Bar ' + index,
  address: 'Street ' + index,
  latitude: 59.91 + index / 1000,
  longitude: 10.75,
  offers: [],
  ...extra,
});

test('a shared evening opens as a Google Maps walking route through its stops', () => {
  const url = new URL(googleWalkingUrl([venue(1), venue(2), venue(3)])!);
  assert.equal(url.origin + url.pathname, 'https://www.google.com/maps/dir/');
  assert.equal(url.searchParams.get('api'), '1');
  assert.equal(url.searchParams.get('travelmode'), 'walking');
  assert.match(url.searchParams.get('origin')!, /^Bar 1, Street 1, /);
  assert.match(url.searchParams.get('destination')!, /^Bar 3, /);
  assert.match(url.searchParams.get('waypoints')!, /^Bar 2, Street 2, /);
  assert.doesNotMatch(decodeURIComponent(url.search), /59\.91/, 'stops are named');
});

test('routes skip unknown and repeated stops and keep at most ten', () => {
  assert.equal(googleWalkingUrl([undefined]), null);
  const single = googleWalkingUrl([venue(1), venue(1)])!;
  assert.match(single, /^https:\/\/www\.google\.com\/maps\/search\//);
  const many = Array.from({ length: 14 }, (_, index) => venue(index));
  const url = new URL(googleWalkingUrl(many)!);
  assert.equal(url.searchParams.get('waypoints')!.split('|').length, MAX_SHARED_STOPS - 2);
  assert.match(url.searchParams.get('destination')!, /^Bar 9, /);
});

test('the message lists the stops after one summary line', () => {
  assert.equal(
    eveningShareText('My evening on Gaute · 2 bars', ['Kvarteret', ' Apollon\n']),
    'My evening on Gaute · 2 bars\n1. Kvarteret\n2. Apollon',
  );
  const names = Array.from({ length: 12 }, (_, index) => 'Bar ' + index);
  assert.match(eveningShareText('Summary', names), /\n10\. Bar 9\n\+2$/);
});
