import test from 'node:test';
import assert from 'node:assert/strict';
import { cityMarkerOffsets, cityMarkerWidth } from '../src/lib/city-marker-layout';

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

test('markers never move sideways and keep their north-to-south order', () => {
  // Measured on the Explore map at zoom 4.5: Copenhagen, Lund and Malmö share a spot.
  const markers = [
    { id: 'lund', x: 743, y: 535, width: 130 },
    { id: 'copenhagen', x: 723, y: 537, width: 170 },
    { id: 'malmo', x: 737, y: 541, width: 140 },
  ];
  const offsets = cityMarkerOffsets(markers, { width: 1280, height: 674 });
  const placed = markers
    .map((marker) => ({ id: marker.id, y: marker.y + offsets[marker.id][1] }))
    .sort((a, b) => a.y - b.y)
    .map((marker) => marker.id);
  assert.deepEqual(placed, ['lund', 'copenhagen', 'malmo']);
  for (const marker of markers) {
    assert.equal(offsets[marker.id][0], 0);
    // A stack of three never moves a city further than one row from its real spot.
    assert.ok(Math.abs(offsets[marker.id][1]) <= 48 + 6);
  }
});

test('a city at the edge of the map is not dragged into the view', () => {
  const offsets = cityMarkerOffsets(
    [
      { id: 'oslo', x: 674, y: 258, width: 140 },
      { id: 'aalesund', x: 465, y: 16, width: 160 },
      { id: 'lund', x: 635, y: 560, width: 130 },
      { id: 'west', x: 10, y: 300, width: 160 },
      { id: 'below', x: 300, y: 700, width: 150 },
    ],
    { width: 1280, height: 674 },
  );
  assert.deepEqual(offsets.aalesund, [0, 0]);
  assert.deepEqual(offsets.west, [0, 0]);
  assert.deepEqual(offsets.below, [0, 0]);
});

test('a stack is slid along the map as a whole to stay on screen', () => {
  const size = { width: 400, height: 300 };
  const offsets = cityMarkerOffsets(
    [
      { id: 'a', x: 200, y: 290, width: 100 },
      { id: 'b', x: 205, y: 292, width: 100 },
      { id: 'c', x: 210, y: 295, width: 100 },
    ],
    size,
  );
  const ys = [290, 292, 295].map((y, index) => y + offsets['abc'[index]][1]);
  assert.ok(ys.every((y) => y >= 22 && y <= size.height - 22));
  assert.ok(ys[1] - ys[0] >= 44 && ys[2] - ys[1] >= 44);
});

test('the layout is the same whatever order the cities are given in', () => {
  const markers = [
    { id: 'a', x: 100, y: 100, width: 120 },
    { id: 'b', x: 110, y: 104, width: 120 },
    { id: 'c', x: 90, y: 98, width: 120 },
  ];
  const size = { width: 800, height: 600 };
  assert.deepEqual(
    cityMarkerOffsets(markers, size),
    cityMarkerOffsets([...markers].reverse(), size),
  );
});
