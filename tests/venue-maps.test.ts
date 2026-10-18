import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  venueAppleMapsUrl,
  venueGoogleMapsUrl,
  venueWalkingDirectionsUrl,
  venueMapsUrl,
} from '../src/lib/venue-maps';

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

test('an observed place ID opens the exact listing with a complete identity fallback', () => {
  const v = venue({
    id: '407',
    name: 'Brødrene Bergh',
    address: 'Karl Johans gate 35, 0162 Oslo',
    googlePlaceId: 'ChIJK0kmY_hvQUYRy1iqgxnVkcA',
    googleMapsUrl: 'https://maps.app.goo.gl/OtherListing',
  });
  const maps = new URL(venueGoogleMapsUrl(v));
  assert.equal(maps.pathname, '/maps/search/');
  assert.equal(maps.searchParams.get('api'), '1');
  assert.equal(maps.searchParams.get('query_place_id'), v.googlePlaceId);
  assert.equal(
    maps.searchParams.get('query'),
    'Brødrene Bergh, Karl Johans gate 35, 0162 Oslo, Oslo, Norway',
  );
  const directions = new URL(venueWalkingDirectionsUrl(v));
  assert.equal(directions.searchParams.get('destination_place_id'), v.googlePlaceId);
  assert.equal(directions.searchParams.get('destination'), maps.searchParams.get('query'));
  assert.equal(directions.searchParams.get('travelmode'), 'walking');
  assert.equal(directions.searchParams.has('origin'), false);
});

test('operator supplied listing and share links retain their real listing identity', () => {
  for (const googleMapsUrl of [
    'https://www.google.com/maps?cid=4290171020911274723',
    'https://maps.google.com/maps?cid=4290171020911274723',
    'https://maps.app.goo.gl/AbC123def456',
    'https://goo.gl/maps/AbC123def456',
    'https://www.google.no/maps/place/Amundsen+Bryggeri/@59.913,10.73,17z/data=!4m2!3m1!1s0x46416e0000000000:0x123456789abcdef',
  ])
    assert.equal(venueGoogleMapsUrl(venue({ googleMapsUrl })), googleMapsUrl);
  const directions = new URL(
    venueWalkingDirectionsUrl(
      venue({ googleMapsUrl: 'https://www.google.com/maps?cid=4290171020911274723' }),
    ),
  );
  assert.match(directions.searchParams.get('destination')!, /Amundsen.*Stortingsgata 20/);
  assert.equal(
    directions.searchParams.has('destination_place_id'),
    false,
    'A CID must not be invented into a Place ID',
  );
});

test('untrusted, private, API-keyed, embedded and bare-coordinate links fall back to the named venue', () => {
  for (const googleMapsUrl of [
    'javascript:alert(1)',
    'http://www.google.com/maps?cid=123',
    'https://google.com.attacker.example/maps?cid=123',
    'https://attacker.example/https://www.google.com/maps',
    'https://www.google.com/url?q=https://attacker.example',
    'https://www.google.com@attacker.example/maps',
    'https://user:pass@www.google.com/maps?cid=123',
    'https://www.google.com/maps/embed/v1/place?key=secret&q=Amundsen',
    'https://www.google.com/maps/embed?pb=public-iframe-data',
    'https://maps.app.goo.gl/AbC123?api_key=secret',
    'https://www.google.com/maps?cid=123&access_token=secret',
    'https://www.google.com/maps/d/u/0/viewer?mid=private',
    'https://www.google.com/maps/@59.91,10.73,17z',
    'https://maps.google.com/?q=59.91,10.73',
    'https://www.google.com/maps/dir/?api=1&destination=Another+pub',
    'https://www.google.com/maps?cid=123\n&key=secret',
    'https://www.google.com/maps?cid=123#key=secret',
    'https://www.google.com/maps/place/%7B%7Bentry.address%7D%7D',
  ]) {
    const result = new URL(venueGoogleMapsUrl(venue({ googleMapsUrl })));
    assert.equal(result.pathname, '/maps/search/', googleMapsUrl);
    assert.match(result.searchParams.get('query')!, /Amundsen.*Stortingsgata 20/, googleMapsUrl);
    assert.equal(result.searchParams.has('key'), false);
  }
});

test('name and full address searches retain Unicode and distinguish each destination', () => {
  for (const [city, name, address, suffix] of [
    ['oslo', 'RØØR', 'Rosenkrantz’ gate 4, 0159 Oslo', 'Oslo, Norway'],
    ['gothenburg', 'Ölrepubliken', 'Kronhusgatan 2B, 411 13 Göteborg', 'Göteborg, Sweden'],
    ['copenhagen', 'Søernes Ølbar', 'Sortedam Dossering 12, 2200 København', 'København, Denmark'],
  ] as const) {
    const v = venue({ city, name, address });
    const maps = new URL(venueGoogleMapsUrl(v)),
      directions = new URL(venueWalkingDirectionsUrl(v));
    assert.equal(maps.searchParams.get('query'), `${name}, ${address}, ${suffix}`);
    assert.equal(directions.searchParams.get('destination'), maps.searchParams.get('query'));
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
    for (const url of [venueGoogleMapsUrl(v), venueWalkingDirectionsUrl(v)]) {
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
    googlePlaceId: 'ChIJGoogleOnly',
  });
  const apple = new URL(venueAppleMapsUrl(v));
  assert.equal(apple.searchParams.get('q'), 'Amundsen Bryggeri & Spiseri, Oslo, Norway');
  assert.equal(
    apple.searchParams.has('place-id'),
    false,
    'Google IDs cannot identify an Apple business listing',
  );
});

test('malformed place IDs never override a safe identity or operator URL', () => {
  for (const googlePlaceId of ['javascript:alert(1)', 'some place', '<script>', 'x'.repeat(2100)]) {
    const v = venue({ googlePlaceId, googleMapsUrl: 'https://maps.app.goo.gl/AbC123def456' });
    assert.equal(venueGoogleMapsUrl(v), v.googleMapsUrl);
    assert.equal(
      new URL(venueWalkingDirectionsUrl(v)).searchParams.has('destination_place_id'),
      false,
    );
  }
});
