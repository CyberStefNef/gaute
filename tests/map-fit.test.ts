import assert from 'node:assert/strict';
import test from 'node:test';
import { fitCamera, ROUTE_MAP_PADDING, ROUTE_MAX_ZOOM } from '../src/lib/map-fit';
import type { LngLat } from '../src/lib/routes';

const size = { width: 358, height: 224 };
const worldPixel = ([lng, lat]: LngLat, zoom: number) => {
  const scale = 512 * 2 ** zoom;
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
};
/** Where each point lands on screen for a fitted camera. */
const project = (points: LngLat[], view: { center: LngLat; zoom: number }) => {
  const centre = worldPixel(view.center, view.zoom);
  return points.map((point) => {
    const pixel = worldPixel(point, view.zoom);
    return { x: pixel.x - centre.x + size.width / 2, y: pixel.y - centre.y + size.height / 2 };
  });
};

test('close route stops are fitted apart at the maximum zoom', () => {
  // Three Oslo stops about 15 m apart.
  const stops: LngLat[] = [
    [10.7522, 59.9139],
    [10.7524, 59.9138],
    [10.7526, 59.9137],
  ];
  const view = fitCamera(stops, size)!;
  assert.equal(view.zoom, ROUTE_MAX_ZOOM);
  const [a, b, c] = project(stops, view);
  // Markers are 34 px wide; at the cap they no longer stack into one pile.
  assert.ok(Math.hypot(b.x - a.x, b.y - a.y) > 34);
  assert.ok(Math.hypot(c.x - b.x, c.y - b.y) > 34);
  // The previous default zoom stacked them.
  const [far, near] = project(stops.slice(0, 2), { ...view, zoom: 13 });
  assert.ok(Math.hypot(near.x - far.x, near.y - far.y) < 5);
});

test('a longer route fits inside the padded map area', () => {
  const route: LngLat[] = [
    [10.735, 59.91],
    [10.76, 59.92],
    [10.75, 59.915],
  ];
  const view = fitCamera(route, size)!;
  assert.ok(view.zoom < ROUTE_MAX_ZOOM);
  for (const point of project(route, view)) {
    assert.ok(point.x >= ROUTE_MAP_PADDING.left - 0.5, `left ${point.x}`);
    assert.ok(point.x <= size.width - ROUTE_MAP_PADDING.right + 0.5, `right ${point.x}`);
    assert.ok(point.y >= ROUTE_MAP_PADDING.top - 0.5, `top ${point.y}`);
    assert.ok(point.y <= size.height - ROUTE_MAP_PADDING.bottom + 0.5, `bottom ${point.y}`);
  }
});

test('a single place or an unmeasured map', () => {
  assert.equal(fitCamera([[10.75, 59.91]], size)?.zoom, ROUTE_MAX_ZOOM);
  assert.equal(fitCamera([[10.75, 59.91]], { width: 0, height: 0 }), undefined);
  assert.equal(fitCamera([], size), undefined);
});
