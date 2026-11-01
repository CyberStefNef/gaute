import { test } from 'node:test';
import assert from 'node:assert/strict';
import { venueAppleMapsUrl, venueGoogleMapsUrl, venueMapsUrl } from '../src/lib/venue-maps';

type MapsVenue = Parameters<typeof venueGoogleMapsUrl>[0];
const venue = (overrides: Partial<MapsVenue> = {}): MapsVenue => ({
  id: '611',
  name: 'Amundsen Bryggeri & Spiseri',
  address: 'Stortingsgata 20, 0161 Oslo',
  latitude: 59.914,
  longitude: 10.733,
  offers: [],
  ...overrides,
});

test('map handover uses Apple Maps on iOS and a system geo link on Android', () => {
  const v = venue({ name: 'RØØR & friends' });
  assert.equal(venueMapsUrl(v, 'apple'), venueAppleMapsUrl(v));
  assert.match(
    decodeURIComponent(venueMapsUrl(v, 'android')),
    /^geo:0,0\?q=RØØR & friends, Stortingsgata/,
  );
  assert.equal(venueMapsUrl(v, 'web'), venueGoogleMapsUrl(v));
});

test('name and full address searches retain Unicode and distinguish each destination', () => {
  for (const [city, name, address, suffix] of [
    ['oslo', 'RØØR', 'Rosenkrantz’ gate 4, 0159 Oslo', 'Oslo, Norway'],
    ['gothenburg', 'Ölrepubliken', 'Kronhusgatan 2B, 411 13 Göteborg', 'Göteborg, Sweden'],
    ['copenhagen', 'Søernes Ølbar', 'Sortedam Dossering 12, 2200 København', 'København, Denmark'],
  ] as const) {
    const v = venue({ city, name, address });
    const maps = new URL(venueGoogleMapsUrl(v));
    assert.equal(maps.searchParams.get('query'), `${name}, ${address}, ${suffix}`);
    assert.equal(maps.searchParams.has('query_place_id'), false);
    assert.ok(!maps.searchParams.get('query')!.includes(String(v.latitude)));
    const apple = new URL(venueAppleMapsUrl(v));
    assert.equal(apple.origin, 'https://maps.apple.com');
    assert.equal(apple.searchParams.get('q'), maps.searchParams.get('query'));
    assert.equal(
      apple.searchParams.has('ll'),
      false,
      'Business identity must take priority over a generic pin',
    );
  }
});

test('only identity-free records use finite valid coordinate fallbacks', () => {
  const coordinates = venue({ name: '', address: '' });
  assert.equal(new URL(venueGoogleMapsUrl(coordinates)).searchParams.get('query'), '59.914,10.733');
  assert.equal(new URL(venueAppleMapsUrl(coordinates)).searchParams.get('q'), '59.914,10.733');
  for (const invalid of [null, NaN, Infinity, -Infinity, 91]) {
    const v = venue({ name: '', address: '', latitude: invalid });
    for (const url of [venueGoogleMapsUrl(v)]) {
      assert.ok(!/NaN|Infinity|null|undefined/.test(url));
      assert.match(url, /^https:\/\/www\.google\.com\/maps\//);
    }
    assert.equal(new URL(venueAppleMapsUrl(v)).searchParams.get('q'), 'Oslo, Norway');
  }
  const named = new URL(venueGoogleMapsUrl(venue({ latitude: NaN, longitude: Infinity })));
  assert.match(named.searchParams.get('query')!, /Amundsen.*Stortingsgata/);
});

test('Apple Maps searches for the venue even without coordinates or an address', () => {
  const v = venue({
    address: '',
    latitude: null,
    longitude: null,
  });
  const apple = new URL(venueAppleMapsUrl(v));
  assert.equal(apple.searchParams.get('q'), 'Amundsen Bryggeri & Spiseri, Oslo, Norway');
  assert.equal(
    apple.searchParams.has('place-id'),
    false,
    'Google IDs cannot identify an Apple business listing',
  );
});
