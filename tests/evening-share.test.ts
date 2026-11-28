import test from 'node:test';
import assert from 'node:assert/strict';
import type { Venue } from '../src/lib/domain';
import { eveningShareText, googleWalkingUrl, MAX_SHARED_STOPS } from '../src/lib/evening-share';
import { CARD_LAYOUT, CARD_LINES, CARD_SIZE, shareCard } from '../src/lib/share-card';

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

test('the image card keeps six lines and counts the rest', () => {
  const base = {
    heading: 'Oslo evening',
    date: '22 November 2026',
    connected: true,
    stats: [],
    footer: 'gaute.beer',
  };
  const short = shareCard({ ...base, lines: ['A', ' B\n'] });
  assert.deepEqual([short.lines, short.more], [['A', 'B'], 0]);
  const six = shareCard({ ...base, lines: ['1', '2', '3', '4', '5', '6'] });
  assert.deepEqual([six.lines.length, six.more], [CARD_LINES, 0]);
  const long = shareCard({ ...base, lines: ['1', '2', '3', '4', '5', '6', '7', '8'] });
  assert.deepEqual([long.lines, long.more], [['1', '2', '3', '4', '5'], 3]);
});

test('the fullest image card leaves room for the stats and footer', () => {
  const { heading, record, stop, stats, footer } = CARD_LAYOUT;
  const chip = record.padY * 2 + record.lines * record.line;
  const stopsTop = heading.top + heading.lines * heading.line + heading.after + chip + record.after;
  assert.ok(stopsTop + CARD_LINES * stop.row <= stats.top);
  // Five lines and the "+N" line take less room than six lines.
  assert.ok(stopsTop + (CARD_LINES - 1) * stop.row + stop.line <= stats.top);
  assert.ok(stats.top + stats.value.line + stats.label.line <= footer.top);
  assert.ok(footer.top + footer.line <= CARD_SIZE.height - CARD_LAYOUT.pad);
  assert.deepEqual(
    [CARD_SIZE.width * CARD_SIZE.scale, CARD_SIZE.height * CARD_SIZE.scale],
    [1080, 1920],
  );
});
