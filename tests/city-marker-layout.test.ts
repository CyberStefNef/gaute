import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cityMarkerOffsets,
  cityMarkerWidth,
  cityMarkerClusters,
} from '../src/lib/city-marker-layout';

test('dense city labels combine into one zoom target without dropping city membership', () => {
  const cities = [
    { id: 'copenhagen', x: 180, y: 400, width: 130 },
    { id: 'malmo', x: 195, y: 402, width: 80 },
    { id: 'lund', x: 204, y: 385, width: 65 },
    { id: 'oslo', x: 140, y: 120, width: 65 },
  ];
  const groups = cityMarkerClusters(cities, { width: 390, height: 700 }, () => 100);
  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups[0].members.map((m) => m.id),
    ['copenhagen', 'malmo', 'lund'],
  );
  assert.equal(groups[0].x, 180);
  assert.deepEqual(
    groups[1].members.map((m) => m.id),
    ['oslo'],
  );
  const zoomed = cityMarkerClusters(
    cities.map((c, i) => ({ ...c, x: i * 180 + 70 })),
    { width: 900, height: 700 },
    () => 100,
  );
  assert.equal(zoomed.length, 4);
  assert.equal(cities.length, 4);
});

test('nearby Copenhagen, Lund and Malmö selectors retain separate 44px hit areas', () => {
  for (const size of [
    { width: 1200, height: 800 },
    { width: 360, height: 640 },
  ]) {
    for (const angle of [0, Math.PI / 2, Math.PI]) {
      const markers = [
        { id: 'copenhagen', dx: -20, dy: 0, label: 'København · 2,633' },
        { id: 'lund', dx: 5, dy: -3, label: 'Lund · 132' },
        { id: 'malmo', dx: 0, dy: 4, label: 'Malmö · 515' },
      ].map(({ id, dx, dy, label }) => ({
        id,
        x: size.width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
        y: size.height - 50 + dx * Math.sin(angle) + dy * Math.cos(angle),
        width: cityMarkerWidth(label),
      }));
      const offsets = cityMarkerOffsets(markers, size);
      const boxes = markers.map((marker) => ({
        ...marker,
        x: marker.x + offsets[marker.id][0],
        y: marker.y + offsets[marker.id][1],
      }));
      for (const [i, box] of boxes.entries()) {
        assert.ok(box.y >= 22 && box.y <= size.height - 22);
        for (const other of boxes.slice(i + 1))
          assert.ok(
            Math.abs(box.x - other.x) >= (box.width + other.width) / 2 ||
              Math.abs(box.y - other.y) >= 44,
          );
      }
    }
  }
});

test('separated cities stay anchored and offscreen cities remain offscreen', () => {
  assert.deepEqual(
    cityMarkerOffsets(
      [
        { id: 'oslo', x: 100, y: 100, width: 140 },
        { id: 'gothenburg', x: 280, y: 200, width: 140 },
        { id: 'offscreen', x: -500, y: 100, width: 140 },
      ],
      { width: 360, height: 640 },
    ),
    { oslo: [0, 0], gothenburg: [0, 0], offscreen: [0, 0] },
  );
});
