import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMapViewportUpdates,
  initialMapBounds,
  type MapViewport,
} from '../src/lib/native-map-viewport';

test('saved native camera bounds wait for layout and exclude other cities on the first marker render', () => {
  const view = { longitude: 10.75, latitude: 59.91, zoom: 14 };
  assert.equal(initialMapBounds(view, { width: 0, height: 0 }), undefined);
  assert.equal(initialMapBounds(null, { width: 390, height: 700 }), undefined);
  const bounds = initialMapBounds(view, { width: 390, height: 700 })!;
  assert.ok(bounds[0] < view.longitude && bounds[2] > view.longitude);
  assert.ok(bounds[1] < view.latitude && bounds[3] > view.latitude);
  assert.ok(bounds[0] > 10.7 && bounds[2] < 10.8);
  assert.ok(bounds[1] > 59.8 && bounds[3] < 60);
  assert.ok(Math.abs(bounds[2] - bounds[0] - (390 / (512 * 2 ** 14)) * 360) < 1e-10);
  const zoomed = initialMapBounds({ ...view, zoom: 15 }, { width: 390, height: 700 })!;
  assert.ok(Math.abs(bounds[2] - bounds[0] - 2 * (zoomed[2] - zoomed[0])) < 1e-10);
});

test('native viewport updates split bubbles during a continuous gesture at a bounded rate', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const published: MapViewport[] = [];
  const updates = createMapViewportUpdates((view) => published.push(view));
  updates.change({ zoom: 12 });
  for (let zoom = 13; zoom <= 18; zoom++) {
    t.mock.timers.tick(10);
    updates.change({ zoom });
  }
  assert.deepEqual(published, [{ zoom: 12, bounds: undefined }]);
  t.mock.timers.tick(40);
  assert.equal(published.at(-1)?.zoom, 18);
  assert.equal(published.length, 2);
  updates.cancel();
});

test('settling flushes the exact viewport and cancels an older pending gesture update', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const published: MapViewport[] = [];
  const updates = createMapViewportUpdates((view) => published.push(view));
  updates.change({ zoom: 12 });
  t.mock.timers.tick(10);
  updates.change({ zoom: 14 });
  const final: MapViewport = { zoom: 15.5, bounds: [10.7, 59.8, 10.8, 60] };
  updates.change(final, true);
  assert.deepEqual(published.at(-1), final);
  t.mock.timers.tick(200);
  assert.equal(published.length, 2);
  assert.deepEqual(published.at(-1), final);
});

test('unmount cancels queued native viewport work', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const published: MapViewport[] = [];
  const updates = createMapViewportUpdates((view) => published.push(view));
  updates.change({ zoom: 12 });
  updates.change({ zoom: 14 });
  updates.cancel();
  t.mock.timers.tick(1000);
  assert.equal(published.length, 1);
});

test('duplicate native events do not reconcile bubbles and a final duplicate cancels stale pending work', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const published: MapViewport[] = [];
  const updates = createMapViewportUpdates((view) => published.push(view));
  const bounds: [number, number, number, number] = [10.7, 59.8, 10.8, 60];
  updates.change({ zoom: 12, bounds });
  t.mock.timers.tick(10);
  updates.change({ zoom: 14, bounds });
  updates.change({ zoom: 12, bounds: [...bounds] }, true);
  t.mock.timers.tick(200);
  assert.equal(
    published.length,
    1,
    'settling cancels the older queued zoom even if the final view repeats',
  );
  updates.change({ zoom: 12, bounds: [...bounds] });
  t.mock.timers.tick(100);
  assert.equal(published.length, 1, 'equivalent arrays describe the same viewport');
  updates.change({ zoom: 12, bounds: [10.71, 59.8, 10.81, 60] });
  assert.equal(published.length, 2, 'a real pan at unchanged zoom still refreshes markers');
});
