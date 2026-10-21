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
