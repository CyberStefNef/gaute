import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupMapPoints, type MapPoint } from '../src/lib/map-points';
import {
  mapClusterSize,
  mapMarkerWidth,
  mapMarkerLayout,
  MAP_MARKER_TOP,
  MAP_MARKER_HEIGHT,
} from '../src/lib/map-markers';
const p = (id: string, price: number, longitude = 10.75): MapPoint => ({
  venue: { id, name: id, address: 'Oslo', latitude: 59.91, longitude, offers: [] },
  offer: {
    id,
    price,
    ml: 500,
    beer: 'Pils',
    condition: 'regular',
    source: 'https://example.org',
    sourceKind: 'menu',
    checkedAt: '2026-10-16',
  },
});
test('dense markers keep the lowest price and account for every nearby place', () => {
  const groups = groupMapPoints([p('expensive', 100), p('cheap', 55), p('far', 80, 10.9)], 12);
  assert.equal(groups.length, 2);
  assert.equal(
    groups.reduce((n, g) => n + g.count, 0),
    3,
  );
  assert.equal(groups.find((g) => g.count === 2)?.point.venue.id, 'cheap');
});

test('MapLibre zoom levels use a 512-pixel world and only merge overlapping footprints', () => {
  const zoom = 13;
  const scale = 512 * 2 ** zoom;
  const size = mapClusterSize(['55', '75']);
  const left = p('left', 55);
  const right = p('right', 75, 10.75 + ((size.width + 8) / scale) * 360);
  assert.equal(groupMapPoints([left, right], zoom, undefined, undefined, size).length, 2);
  assert.equal(groupMapPoints([left, right], zoom - 1, undefined, undefined, size).length, 1);
});

test('equal-price groups and their members remain stable when search results reorder', () => {
  const points = [p('b', 75), p('a', 75), p('c', 75)];
  assert.deepEqual(groupMapPoints(points, 14), groupMapPoints([...points].reverse(), 14));
  assert.equal(groupMapPoints(points, 14)[0].point.venue.id, 'a');
});

test('a place that overlaps two bubbles joins the nearest anchor and preserves each lowest price', () => {
  const zoom = 13;
  const at = (pixels: number) => 10.75 + (pixels / (512 * 2 ** zoom)) * 360;
  const groups = groupMapPoints(
    [p('left', 55, at(0)), p('right', 65, at(70)), p('between', 85, at(44))],
    zoom,
  );
  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups.find((g) => g.point.venue.id === 'right')?.members.map((p) => p.venue.id),
    ['right', 'between'],
  );
});
test('map selection keeps the lowest cluster price and viewport omits offscreen markers', () => {
  const groups = groupMapPoints(
    [p('selected', 100), p('cheap', 55), p('far', 80, 10.9)],
    12,
    'selected',
    [10.74, 59.9, 10.76, 59.92],
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0].point.venue.id, 'cheap');
  assert.equal(groups[0].count, 2);
});

test('nearby labels merge across grid boundaries without losing the cheapest price', () => {
  const scale = 512 * 2 ** 12;
  const boundary =
    (((Math.floor((((10.75 + 180) / 360) * scale) / 66) + 1) * 66) / scale) * 360 - 180;
  const groups = groupMapPoints(
    [p('left', 90, boundary - 0.00001), p('right', 60, boundary + 0.00001)],
    12,
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0].point.venue.id, 'right');
  assert.equal(groups[0].count, 2);
});

test('overlapping prices in different currencies remain separate and compare only within their currency', () => {
  const nok = p('nok', 90),
    sek = p('sek', 59),
    sekCheap = p('sek-cheap', 49);
  sek.venue.city = 'gothenburg';
  sek.offer.currency = 'SEK';
  sekCheap.venue.city = 'gothenburg';
  sekCheap.offer.currency = 'SEK';
  const groups = groupMapPoints([nok, sek, sekCheap], 12);
  assert.equal(groups.length, 2);
  assert.equal(
    groups.find((group) => group.point.offer.currency === 'SEK')?.point.venue.id,
    'sek-cheap',
  );
  assert.equal(groups.find((group) => group.point.venue.id === 'nok')?.count, 1);
  assert.equal(groups.find((group) => group.point.offer.currency === 'SEK')?.count, 2);
});

test('cluster membership keeps every selectable place, including identical coordinates at maximum zoom', () => {
  const points = [p('expensive', 100), p('cheap', 55), p('another', 75)];
  for (const zoom of [5, 12, 18]) {
    const groups = groupMapPoints(points, zoom);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].point.venue.id, 'cheap');
    assert.equal(groups[0].count, 3);
    assert.deepEqual(groups[0].members.map((member) => member.venue.id).sort(), [
      'another',
      'cheap',
      'expensive',
    ]);
  }
});

test('selection preserves the cheapest representative and all visible members', () => {
  const selected = p('selected', 100),
    cheap = p('cheap', 55),
    offscreen = p('offscreen', 40, 10.9);
  const groups = groupMapPoints(
    [cheap, offscreen, selected],
    12,
    'selected',
    [10.74, 59.9, 10.76, 59.92],
  );
  assert.equal(groups[0].point, cheap);
  assert.equal(groups[0].count, groups[0].members.length);
  assert.deepEqual(groups[0].members, [cheap, selected]);
  assert.equal(selected.offer.price, 100);
  assert.ok(!groups.some((group) => group.members.includes(offscreen)));
});

test('each bubble keeps its lowest price regardless of selection, input order or zoom', () => {
  const points = [p('expensive', 100), p('cheap', 55), p('another', 75)];
  for (const zoom of [5, 12, 18]) {
    for (const selected of [undefined, ...points.map((point) => point.venue.id)]) {
      for (const input of [points, [...points].reverse()]) {
        const groups = groupMapPoints(input, zoom, selected);
        assert.equal(groups.length, 1);
        assert.equal(groups[0].point.venue.id, 'cheap');
        assert.equal(groups[0].count, 3);
        assert.deepEqual(
          groups[0].members.map((member) => member.venue.id),
          ['cheap', 'another', 'expensive'],
        );
      }
    }
  }
});

test('the lowest cluster price uses the half-litre comparison across serving sizes', () => {
  const large = p('large', 80),
    small = p('small', 55);
  large.offer.ml = 1000;
  const groups = groupMapPoints([small, large], 12, 'small');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].point, large);
  assert.equal(groups[0].count, 2);
});

test('compact pills reveal nearby bars at the same zoom while preserving dense cluster membership', () => {
  const zoom = 12,
    scale = 512 * 2 ** zoom;
  const left = p('left', 55),
    right = p('right', 75, 10.75 + (82 / scale) * 360);
  const old = groupMapPoints([left, right], zoom, undefined, undefined, { width: 86, height: 54 });
  const compact = groupMapPoints(
    [left, right],
    zoom,
    undefined,
    undefined,
    mapClusterSize(['55', '75']),
  );
  assert.equal(old.length, 1);
  assert.equal(compact.length, 2);
  assert.equal(
    compact.reduce((sum, group) => sum + group.members.length, 0),
    2,
  );
  assert.ok(mapMarkerWidth('75') < 76);
});

test('one- through four-digit counts fit above the price text and remain inside the clustered footprint', () => {
  for (const label of ['55', '140', '6.3']) {
    for (const count of [1, 2, 12, 160, 1500]) {
      const layout = mapMarkerLayout(label, count);
      const footprint = mapClusterSize([label], count);
      const textTop = MAP_MARKER_TOP + (MAP_MARKER_HEIGHT - 16) / 2;
      assert.ok(textTop >= 14, 'the count ends above the price text');
      assert.ok(layout.badgeLeft + layout.countWidth <= layout.width);
      assert.ok(footprint.width > layout.width);
      assert.ok(footprint.height > layout.height);
    }
  }
});
