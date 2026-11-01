import test, { afterEach } from 'node:test';
import { CompanionBehavior } from '@gaute/companion-engine';
import assert from 'node:assert/strict';
import { mapMarkerBounds } from '../src/lib/map-markers';
import {
  MapCompanion,
  companionRect,
  companionMapRect,
  companionInside,
  companionReentry,
  companionInspectionPoint,
  companionInterpolate,
  type CompanionFrame,
  type CompanionMapAdapter,
  type CompanionCoordinate,
} from '../src/lib/map-companion';

const actors = new Set<MapCompanion>();
const behaviors = new Set<CompanionBehavior>();
afterEach(() => {
  for (const actor of actors) actor.dispose();
  actors.clear();
  for (const behavior of behaviors) behavior.dispose();
  behaviors.clear();
});
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function fixture() {
  let now = 10000;
  const camera = { scale: 1 };
  const pan = { x: 0, y: 0 };
  const frames: CompanionFrame[] = [],
    inspected: string[] = [];
  const size = { width: 400, height: 500 };
  const project = (at: CompanionCoordinate) => ({
    x: 200 + (at.longitude - 12) * 100000 * camera.scale + pan.x,
    y: 250 - (at.latitude - 58) * 100000 * camera.scale + pan.y,
  });
  const unproject = (at: { x: number; y: number }) => ({
    longitude: 12 + (at.x - 200 - pan.x) / (100000 * camera.scale),
    latitude: 58 - (at.y - 250 - pan.y) / (100000 * camera.scale),
  });
  const adapter: CompanionMapAdapter = {
    size: () => size,
    project,
    unproject,
    inspect: (id) => inspected.push(id),
  };
  const behavior = new CompanionBehavior({
    owner: 'map',
    manualNow: now,
    policy: { idleMs: 800, inspectMs: 3200, exploreEvery: 1 },
  });
  behaviors.add(behavior);
  const actor = new MapCompanion(
    adapter,
    (frame) => frames.push(frame),
    () => now,
    behavior,
  );
  actors.add(actor);
  return {
    actor,
    behavior,
    adapter,
    frames,
    inspected,
    pan,
    camera,
    size,
    project,
    unproject,
    last: () => frames.at(-1)!,
    advance: (ms: number) => {
      now += ms;
      actor.advance(now);
    },
  };
}

test('map throws coast and bounce at the actual viewport edges without gravity', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.beginDrag();
  await flush();
  f.actor.dragBy({ x: 100, y: -60 });
  f.actor.endDrag({ x: 1400, y: -700 });
  let bounced = false,
    previous = 0;
  for (let i = 0; i < 120; i++) {
    f.advance(50);
    await flush();
    const point = f.project(f.last().coordinate);
    assert.ok(companionInside(point, companionMapRect(f.size)));
    if (i > 0 && point.x < previous && f.last().mode === 'slide') bounced = true;
    previous = point.x;
  }
  assert.ok(bounced);
});

test('pausing or regrabbing interrupts a map throw without stale physics resuming', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.beginDrag();
  await flush();
  f.actor.endDrag({ x: 1400, y: -700 });
  f.advance(50);
  await flush();
  f.actor.setPaused(true);
  const position = f.last().coordinate;
  f.advance(2000);
  await flush();
  assert.deepEqual(f.last().coordinate, position);
  f.actor.setPaused(false);
  f.actor.beginDrag();
  await flush();
  f.actor.dragBy({ x: -30, y: 20 });
  f.actor.endDrag({ x: 0, y: 0 });
  f.advance(100);
  await flush();
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
});

test('roaming visits real visible bars without opening them until Gaute is tapped', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.configure({
    venues: [{ id: 'pub', name: 'A real bar', ...f.unproject({ x: 270, y: 170 }) }],
  });
  f.advance(1000);
  await flush();
  assert.equal(f.last().mode, 'walk');
  f.advance(7000);
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, 'pub');
  assert.deepEqual(f.inspected, []);
  f.actor.interact();
  assert.deepEqual(f.inspected, ['pub']);
  f.actor.dispose();
});

test('late marker layout changes release an interrupted journey and resume roaming', async () => {
  const f = fixture();
  await f.actor.refresh();
  const venue = { id: 'pub', name: 'Pub', ...f.unproject({ x: 270, y: 170 }) };
  f.actor.configure({ venues: [venue] });
  f.advance(1000);
  await flush();
  assert.equal(f.behavior.getSnapshot().phase, 'moving');
  f.advance(200);
  const before = f.last().coordinate;
  f.actor.configure({
    venues: [{ ...venue, marker: { left: -35, right: 35, top: -12, bottom: 12 } }],
  });
  assert.deepEqual(f.last().coordinate, before);
  assert.equal(f.behavior.getSnapshot().phase, 'ready');
  f.advance(50);
  await flush();
  assert.equal(f.behavior.getSnapshot().phase, 'moving');
  f.advance(200);
  assert.notDeepEqual(f.last().coordinate, before);
});

test('removing a venue during a journey cannot strand the map actor in moving', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.configure({ venues: [{ id: 'pub', name: 'Pub', ...f.unproject({ x: 270, y: 170 }) }] });
  f.advance(1000);
  await flush();
  assert.equal(f.behavior.getSnapshot().phase, 'moving');
  f.actor.configure({ venues: [] });
  assert.equal(f.behavior.getSnapshot().phase, 'ready');
  f.advance(50);
  await flush();
  assert.equal(f.behavior.getSnapshot().phase, 'moving');
  const before = f.last().coordinate;
  f.advance(200);
  assert.notDeepEqual(f.last().coordinate, before);
});

test('map readiness retries an initial projection failure without a camera gesture', async () => {
  const f = fixture();
  const unproject = f.adapter.unproject;
  f.adapter.unproject = () => {
    throw new Error('Map is not ready');
  };
  await f.actor.refresh();
  assert.equal(f.frames.length, 0);
  f.adapter.unproject = unproject;
  f.actor.cameraSettled();
  await flush();
  assert.equal(f.last().mode, 'idle');
  f.actor.dispose();
});

test('layout changes refresh once while equivalent native props preserve pending projection work', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.configure({ venues: [], size: { ...f.size } });
  await flush();
  let projections = 0;
  let finish!: (point: { x: number; y: number }) => void;
  f.adapter.project = () => {
    projections++;
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  f.size.width = 500;
  f.actor.configure({ venues: [], size: { ...f.size } });
  assert.equal(projections, 1);
  for (let i = 0; i < 10; i++) f.actor.configure({ venues: [], size: { ...f.size } });
  assert.equal(projections, 1);
  finish(f.project(f.last().coordinate));
  await flush();
  f.actor.configure({ venues: [], size: { ...f.size } });
  assert.equal(projections, 1);
  f.size.height = 600;
  f.actor.configure({ venues: [], size: { ...f.size } });
  assert.equal(projections, 2);
  finish(f.project(f.last().coordinate));
  await flush();
});

test('panning a long distance produces a bounded return from the nearest edge without moving the camera', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.cameraMoving();
  f.pan.x = 250000;
  f.actor.cameraSettled();
  await flush();
  assert.equal(f.last().mode, 'jump');
  assert.ok(Math.abs(f.project(f.last().coordinate).x - 442) < 0.001);
  f.advance(1100);
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  assert.equal(f.last().mode, 'idle');
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  assert.equal(f.pan.x, 250000);
  assert.deepEqual(f.inspected, []);
  f.actor.dispose();
});

test('Gaute keeps changing position and running frames throughout a held pan', async () => {
  const f = fixture();
  await f.actor.refresh();
  const initial = f.last().coordinate;
  f.actor.cameraMoving();
  f.pan.x = -240;
  for (let i = 0; i < 16; i++) {
    f.pan.x -= 8;
    f.actor.cameraMoving();
    f.advance(50);
    await flush();
    assert.equal(f.last().mode, 'run');
  }
  assert.notDeepEqual(f.last().coordinate, initial);
  assert.ok(new Set(f.frames.slice(-16).map((frame) => frame.frame)).size > 3);
  assert.ok(new Set(f.frames.slice(-16).map((frame) => frame.coordinate.longitude)).size > 3);
  assert.equal(f.pan.x, -368);
  f.actor.dispose();
});

test('dragging then holding still finishes the return without a release event', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.pan.x = -1500;
  f.actor.cameraMoving();
  f.advance(50);
  await flush();
  assert.equal(f.last().mode, 'run');
  f.advance(150);
  await flush();
  assert.equal(f.last().mode, 'jump');
  f.advance(450);
  assert.ok(f.last().lift > 40);
  f.advance(600);
  assert.equal(f.last().mode, 'idle');
  const landed = f.project(f.last().coordinate);
  assert.ok(companionInside(landed, companionRect(f.size)));
  assert.ok(Math.abs(landed.x - f.size.width / 2) > 40);
  f.actor.cameraSettled(); // A later physical release must not restart the return.
  await flush();
  assert.equal(f.last().mode, 'idle');
  f.advance(1200);
  await flush();
  assert.equal(f.last().mode, 'walk');
  f.actor.dispose();
});

test('duplicate native camera notifications do not hold recovery until finger release', async () => {
  const f = fixture();
  await f.actor.refresh();
  const camera = { center: [12, 58] as const, zoom: 14, bearing: 0, pitch: 0 };
  f.actor.cameraMoving(camera);
  f.pan.x = 2000;
  for (let i = 0; i < 6; i++) {
    f.actor.cameraMoving({ ...camera });
    f.advance(50);
    await flush();
  }
  assert.equal(f.last().mode, 'jump');
  f.advance(1100);
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  f.actor.dispose();
});

test('a resumed drag interrupts recovery and keeps running, without chasing the center inside the map', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.cameraMoving();
  f.pan.x = -1500;
  f.advance(200);
  await flush();
  f.advance(400);
  assert.equal(f.last().mode, 'jump');
  f.actor.cameraMoving();
  f.pan.x += 50;
  f.advance(50);
  await flush();
  assert.equal(f.last().mode, 'run');
  assert.equal(f.last().lift, 0);
  f.actor.cameraSettled();
  await flush();
  f.advance(1100);
  const at = f.last().coordinate;
  f.actor.cameraMoving();
  f.advance(50);
  await flush();
  assert.deepEqual(f.last().coordinate, at);
  f.actor.dispose();
});

test('return styles alternate jump, slide, run and land well inside the visible area', async () => {
  const f = fixture();
  await f.actor.refresh();
  for (const motion of ['jump', 'slide', 'run']) {
    f.actor.cameraMoving();
    f.pan.x += 2000;
    f.actor.cameraSettled();
    await flush();
    assert.equal(f.last().mode, motion);
    const start = f.project(f.last().coordinate);
    f.actor.cameraSettled();
    await flush(); // Map engines can emit both moveend and zoomend.
    await f.actor.refresh(); // Native viewport props can refresh after the end event.
    assert.equal(f.last().mode, motion);
    f.advance(400);
    if (motion === 'jump') assert.ok(f.last().lift > 40);
    if (motion === 'slide') {
      assert.ok(f.project(f.last().coordinate).x < start.x - 100);
    }
    f.advance(1100);
    const point = f.project(f.last().coordinate),
      rect = companionRect(f.size);
    assert.ok(companionInside(point, rect));
    assert.ok(point.x >= rect.left + (rect.right - rect.left) * 0.19);
    assert.ok(point.x <= rect.right - (rect.right - rect.left) * 0.19);
    assert.equal(f.last().lift, 0);
  }
  f.actor.dispose();
});

test('native camera chasing allows only one pending projection and ignores results after the gesture ends', async () => {
  const f = fixture();
  await f.actor.refresh();
  const project = f.adapter.project;
  let calls = 0;
  let release!: (point: { x: number; y: number }) => void;
  f.adapter.project = (coordinate) => {
    if (++calls === 1)
      return new Promise((resolve) => {
        release = resolve;
      });
    return project(coordinate);
  };
  f.actor.cameraMoving();
  f.pan.x = -1000;
  f.advance(50);
  f.advance(50);
  f.advance(50);
  f.actor.cameraMoving();
  f.advance(50);
  assert.equal(calls, 1);
  assert.equal(f.last().mode, 'run');
  f.actor.cameraSettled();
  await flush();
  const at = f.last().coordinate;
  release({ x: -1000000, y: 200 });
  await flush();
  assert.deepEqual(f.last().coordinate, at);
  f.actor.dispose();
});

test('pause and reduced motion suppress camera chasing but still relocate safely after a pan', async () => {
  for (const preference of ['pause', 'reduce']) {
    const f = fixture();
    await f.actor.refresh();
    if (preference === 'pause') f.actor.togglePause();
    else f.actor.setReducedMotion(true);
    await flush();
    const at = f.last().coordinate;
    f.actor.cameraMoving();
    f.pan.x = -2000;
    f.advance(100);
    await flush();
    assert.equal(f.last().mode, 'idle');
    assert.deepEqual(f.last().coordinate, at);
    f.actor.cameraSettled();
    await flush();
    assert.equal(f.last().mode, 'idle');
    assert.equal(f.last().lift, 0);
    assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
    f.actor.dispose();
  }
});

test('map taps survive the selection panel closing and use the new viewport inset', async () => {
  const f = fixture();
  await f.actor.refresh();
  const pub = { id: 'pub', name: 'A real bar', ...f.unproject({ x: 230, y: 150 }) };
  f.actor.configure({ venues: [pub], selected: pub.id, bottomInset: 176 });
  await flush();
  const goal = f.unproject({ x: 100, y: 340 });
  const walking = f.actor.walkTo(goal);
  f.actor.configure({ venues: [pub], bottomInset: 96 });
  await walking;
  await flush();
  f.advance(7000);
  assert.ok(
    Math.hypot(f.project(f.last().coordinate).x - 100, f.project(f.last().coordinate).y - 340) <
      0.001,
  );
  assert.equal(f.last().venue, undefined);
  f.actor.dispose();
});

test('zoom changes keep Gaute small while he runs during the gesture and recovers afterward', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.cameraMoving();
  const at = f.last().coordinate;
  f.actor.setZoom(10);
  assert.equal(f.last().spriteSize, 32);
  assert.deepEqual(f.last().coordinate, at);
  f.actor.setZoom(14);
  assert.equal(f.last().spriteSize, 40);
  f.actor.setZoom(22);
  assert.equal(f.last().spriteSize, 48);
  f.actor.setZoom(Number.NaN);
  assert.equal(f.last().spriteSize, 48);
  f.camera.scale = 64;
  f.advance(50);
  await flush();
  assert.equal(f.last().mode, 'run');
  assert.notDeepEqual(f.last().coordinate, at);
  f.actor.cameraSettled();
  await flush();
  assert.equal(f.last().mode, 'jump');
  f.advance(1100);
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  assert.equal(f.camera.scale, 64);
  f.actor.dispose();
});

test('filtering out a bar cancels an inspection or an in-flight visit', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.configure({
    venues: [{ id: 'gone', name: 'Filtered out', ...f.unproject({ x: 240, y: 150 }) }],
  });
  f.advance(1000);
  await flush();
  assert.equal(f.last().mode, 'walk');
  f.actor.configure({ venues: [] });
  f.advance(7000);
  assert.notEqual(f.last().venue?.id, 'gone');
  f.actor.dispose();
});

test('holding Gaute pauses roaming, and backgrounding stops all actor updates', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.togglePause();
  const at = f.last().coordinate;
  f.advance(20000);
  await flush();
  assert.equal(f.last().paused, true);
  assert.deepEqual(f.last().coordinate, at);
  f.actor.setActive(false);
  const count = f.frames.length;
  f.advance(20000);
  assert.equal(f.frames.length, count);
  f.actor.setActive(true);
  await flush();
  f.actor.interact();
  assert.equal(f.last().paused, false);
  f.actor.dispose();
});

test('a paused map avatar stops its polling timer until explicitly resumed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  let polls = 0;
  const advance = f.actor.advance.bind(f.actor);
  f.actor.advance = (now?: number) => {
    polls++;
    advance(now);
  };
  f.actor.start();
  await flush();
  t.mock.timers.tick(50);
  assert.equal(polls, 1);
  f.actor.setPaused(true);
  polls = 0;
  t.mock.timers.tick(60_000);
  assert.equal(polls, 0, 'resting must stop the 20 Hz actor timer');
  f.actor.setActive(false);
  f.actor.setActive(true);
  await flush();
  t.mock.timers.tick(60_000);
  assert.equal(polls, 0, 'foregrounding cannot restart a paused actor timer');
  f.actor.setPaused(false);
  t.mock.timers.tick(50);
  assert.equal(polls, 1);
});

test('reduced motion stops map-avatar polling, and restoring motion starts exactly one timer', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  let polls = 0;
  const advance = f.actor.advance.bind(f.actor);
  f.actor.advance = (now?: number) => {
    polls++;
    advance(now);
  };
  f.actor.start();
  await flush();
  f.actor.setReducedMotion(true);
  t.mock.timers.tick(60_000);
  assert.equal(polls, 0);
  f.actor.setPaused(true);
  f.actor.setReducedMotion(false);
  t.mock.timers.tick(60_000);
  assert.equal(polls, 0, 'the pause still applies when system reduced motion turns off');
  f.actor.setPaused(false);
  f.actor.start();
  f.actor.setPaused(false);
  t.mock.timers.tick(100);
  assert.equal(polls, 2);
  f.actor.dispose();
  t.mock.timers.tick(60_000);
  assert.equal(polls, 2);
});

test('pausing prevents terrain work and ignores terrain results that arrive after the pause', async () => {
  const f = fixture();
  let samples = 0;
  let resolve!: (sample: { kind: 'water'; clearance: number }) => void;
  f.adapter.terrain = () => {
    samples++;
    return new Promise((done) => {
      resolve = done;
    });
  };
  await f.actor.refresh();
  assert.equal(samples, 1);
  f.actor.setPaused(true);
  const paused = f.last();
  const draws = f.frames.length;
  resolve({ kind: 'water', clearance: 1000 });
  await flush();
  for (let i = 0; i < 100; i++) f.advance(150);
  assert.equal(samples, 1);
  assert.equal(f.frames.length, draws);
  assert.equal(f.last(), paused);
});

test('filter changes during an asynchronous native projection cannot send Gaute to a removed bar', async () => {
  const f = fixture();
  await f.actor.refresh();
  const unproject = f.adapter.unproject;
  let calls = 0;
  let release!: () => void;
  f.adapter.unproject = async (point) => {
    if (++calls === 2) await new Promise<void>((resolve) => (release = resolve));
    return unproject(point);
  };
  f.actor.configure({
    venues: [{ id: 'gone', name: 'Filtered out', ...f.unproject({ x: 240, y: 150 }) }],
  });
  f.advance(1000);
  await flush();
  f.actor.configure({ venues: [] });
  release();
  await flush();
  assert.equal(f.last().mode, 'idle');
  assert.equal(f.last().venue, undefined);
  f.actor.dispose();
});

test('reduced motion disables automatic walking and relocates into view without a run', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.setReducedMotion(true);
  await flush();
  const at = f.last().coordinate;
  f.advance(20000);
  await flush();
  assert.deepEqual(f.last().coordinate, at);
  f.actor.cameraMoving();
  f.pan.x = -9000;
  f.actor.cameraSettled();
  await flush();
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  assert.equal(f.last().mode, 'idle');
  assert.equal(f.last().frame, 0);
  f.actor.dispose();
});

test('late native projection results cannot revive an unmounted actor', async () => {
  let release!: (point: CompanionCoordinate) => void;
  const frames: CompanionFrame[] = [];
  const f = fixture();
  const actor = new MapCompanion(
    {
      ...f.adapter,
      unproject: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    },
    (frame) => frames.push(frame),
  );
  const pending = actor.refresh();
  actor.dispose();
  release({ latitude: 58, longitude: 12 });
  await pending;
  assert.deepEqual(frames, []);
});

test('map-plane interpolation crosses the date line by the short route and remains finite at high latitudes', () => {
  const mid = companionInterpolate(
    { latitude: 80, longitude: 179 },
    { latitude: 82, longitude: -179 },
    0.5,
  );
  assert.ok(Math.abs(Math.abs(mid.longitude) - 180) < 0.001);
  assert.ok(mid.latitude > 80 && mid.latitude < 82);
  for (const latitude of [-90, 90]) {
    const at = companionInterpolate(
      { latitude, longitude: 0 },
      { latitude: 58, longitude: 12 },
      0.5,
    );
    assert.ok(Number.isFinite(at.latitude));
  }
});

test('inspection puts the pointing fingertip beside the actual pill edge at each zoom and label width', () => {
  const bar = { x: 180, y: 120 },
    rect = companionRect({ width: 400, height: 500 });
  for (const label of ['9', '125', '€ 12.5'])
    for (const count of [1, 12])
      for (const spriteSize of [32, 40, 48]) {
        const marker = mapMarkerBounds(label, count);
        const feet = companionInspectionPoint(bar, rect, spriteSize, marker);
        assert.ok(feet);
        assert.ok(companionInside(feet, rect));
        const handX = feet.x + (feet.x < bar.x ? 1 : -1) * spriteSize * (80 / 192);
        const handY = feet.y - spriteSize * (120 / 192);
        const gap = feet.x < bar.x ? bar.x + marker.left - handX : handX - bar.x - marker.right;
        assert.ok(Math.abs(gap - 2) < 0.001);
        assert.ok(Math.abs(handY - (bar.y + (marker.top + marker.bottom) / 2)) < 0.001);
      }
});

test('edge inspections use the other side or skip the bar instead of standing far away', () => {
  const rect = companionRect({ width: 400, height: 500 });
  const rightSide = companionInspectionPoint({ x: 84, y: 150 }, rect);
  assert.ok(rightSide && rightSide.x > 84);
  assert.equal(companionInspectionPoint({ x: 12, y: 150 }, rect), undefined);
});

test('glass tricks start with a held pint, finish their cycle, and repeated taps select both tricks', async () => {
  const f = fixture();
  await f.actor.refresh();
  const at = f.last().coordinate;
  f.actor.interact();
  assert.equal(f.last().mode, 'wave');
  f.actor.interact();
  assert.equal(f.last().mode, 'flip');
  assert.equal(f.last().frame, 0);
  f.advance(750);
  assert.equal(f.last().frame, 4);
  assert.deepEqual(f.last().coordinate, at);
  f.advance(750);
  assert.equal(f.last().mode, 'idle');
  f.actor.interact();
  assert.equal(f.last().mode, 'balance');
  assert.equal(f.last().frame, 0);
  f.advance(750);
  assert.equal(f.last().frame, 4);
  f.actor.togglePause();
  f.advance(5000);
  assert.equal(f.last().mode, 'idle');
  assert.equal(f.last().paused, true);
  f.actor.dispose();
});

test('autonomous map routines stay calm and reserve glass tricks for user actions', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.advance(16000);
  await flush();
  assert.ok(!['flip', 'balance', 'wave'].includes(f.last().mode));
  f.actor.cameraMoving();
  f.actor.setZoom(15);
  assert.equal(f.last().mode, 'run');
  f.advance(100);
  assert.equal(f.last().mode, 'run');
  f.actor.dispose();
});

test('recovery fits a compact viewport', () => {
  const size = { width: 320, height: 400 },
    rect = companionRect(size);
  for (const at of [
    { x: -10000, y: 100 },
    { x: 80, y: -10000 },
    { x: 100, y: 10000 },
  ]) {
    const recovery = companionReentry(at, size, rect);
    assert.ok(companionInside(recovery.destination, rect));
    assert.ok(recovery.duration <= 1050);
  }
});

async function inspectionFixture() {
  const f = fixture();
  await f.actor.refresh();
  const venue = { id: 'pub', name: 'A real bar', ...f.unproject({ x: 240, y: 150 }) };
  f.actor.configure({ venues: [venue] });
  f.advance(1000);
  await flush();
  f.advance(7000);
  assert.equal(f.last().mode, 'inspect');
  return { ...f, venue };
}

test('guiding away or backgrounding clears the previous inspection bubble', async () => {
  for (const interrupt of ['guide', 'background']) {
    const f = await inspectionFixture();
    if (interrupt === 'guide') await f.actor.walkTo(f.unproject({ x: 100, y: 250 }));
    else {
      f.actor.setActive(false);
      f.actor.setActive(true);
      await flush();
    }
    assert.equal(f.last().venue, undefined);
    f.actor.dispose();
  }
});

test('events after disposal or while hidden cannot draw, pause, or open bars', async () => {
  for (const end of ['dispose', 'background']) {
    const f = await inspectionFixture();
    if (end === 'dispose') f.actor.dispose();
    else f.actor.setActive(false);
    const count = f.frames.length;
    f.actor.interact();
    f.actor.togglePause();
    f.actor.setZoom(18);
    f.actor.setReducedMotion(true);
    f.actor.cameraMoving();
    f.actor.cameraSettled();
    await f.actor.walkTo(f.unproject({ x: 120, y: 180 }));
    await flush();
    assert.equal(f.frames.length, count);
    assert.deepEqual(f.inspected, []);
    f.actor.dispose();
  }
});

test('failed recovery projection leaves a grounded idle pose, then retries successfully', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.cameraMoving();
  f.pan.x = -2000;
  const project = f.adapter.project;
  f.adapter.project = () => {
    throw new Error('Map temporarily unavailable');
  };
  f.actor.cameraSettled();
  await flush();
  f.advance(1000);
  await flush();
  assert.equal(f.last().mode, 'idle');
  assert.equal(f.last().lift, 0);
  f.adapter.project = project;
  await f.actor.refresh();
  f.advance(1100);
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  f.actor.dispose();
});

test('a held pan during initial projection still initializes without a release', async () => {
  const f = fixture();
  const unproject = f.adapter.unproject;
  let release!: (coordinate: CompanionCoordinate) => void;
  f.adapter.unproject = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const pending = f.actor.refresh();
  f.actor.cameraMoving();
  f.adapter.unproject = unproject;
  release(f.unproject({ x: 200, y: 200 }));
  await pending;
  f.advance(250);
  await flush();
  assert.ok(f.last());
  assert.equal(f.last().mode, 'idle');
  f.actor.dispose();
});

test('a delayed manual destination does not start a competing automatic walk or retain the old pose', async () => {
  const f = await inspectionFixture();
  const project = f.adapter.project;
  let release!: (point: { x: number; y: number }) => void;
  let calls = 0;
  f.adapter.project = (coordinate) =>
    ++calls === 1
      ? new Promise((resolve) => {
          release = resolve;
        })
      : project(coordinate);
  const before = f.last().coordinate;
  const walking = f.actor.walkTo(f.unproject({ x: 100, y: 260 }));
  await flush();
  f.advance(5000);
  await flush();
  assert.equal(f.last().mode, 'idle');
  assert.equal(f.last().venue, undefined);
  assert.deepEqual(f.last().coordinate, before);
  release(f.project(before));
  await walking;
  f.advance(12000);
  assert.ok(Math.abs(f.project(f.last().coordinate).x - 100) < 0.01);
  f.actor.dispose();
});

test('resizing while roaming cancels an endpoint outside the new map area', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.configure({ venues: [{ id: 'pub', name: 'Pub', ...f.unproject({ x: 300, y: 300 }) }] });
  f.advance(1000);
  await flush();
  assert.equal(f.last().mode, 'walk');
  f.size.width = 220;
  f.size.height = 350;
  await f.actor.refresh();
  f.advance(15000);
  await flush();
  assert.ok(companionInside(f.project(f.last().coordinate), companionMapRect(f.size)));
  f.actor.dispose();
});

test('a bar chosen during a jump interrupts the return and is reached within 750ms', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.cameraMoving();
  f.pan.x = 2000;
  f.actor.cameraSettled();
  await flush();
  const selected = { id: 'selected', name: 'Chosen bar', ...f.unproject({ x: 105, y: 120 }) };
  const nearer = { id: 'nearer', name: 'Nearby bar', ...f.unproject({ x: 290, y: 180 }) };
  f.actor.configure({ venues: [nearer, selected], selected: selected.id });
  await flush();
  assert.equal(f.last().mode, 'run');
  assert.equal(f.last().lift, 0);
  f.advance(750);
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, selected.id);
  f.actor.dispose();
});

test('renamed or repositioned bars cannot leave a stale inspection bubble', async () => {
  const f = await inspectionFixture();
  f.actor.configure({ venues: [{ ...f.venue, name: 'New name' }] });
  assert.equal(f.last().venue?.name, 'New name');
  f.actor.configure({ venues: [{ ...f.venue, longitude: f.venue.longitude + 0.001 }] });
  assert.notEqual(f.last().mode, 'inspect');
  assert.equal(f.last().venue, undefined);
  f.actor.dispose();
});

test('invalid map projections or tap coordinates cannot poison the visible actor', async () => {
  const f = fixture();
  await f.actor.refresh();
  const before = f.last().coordinate;
  await f.actor.walkTo({ latitude: NaN, longitude: Infinity });
  f.advance(1000);
  await flush();
  assert.ok(Number.isFinite(f.last().coordinate.latitude));
  assert.ok(Number.isFinite(f.last().coordinate.longitude));
  f.adapter.unproject = () => ({ latitude: NaN, longitude: Infinity });
  await f.actor.walkTo(f.unproject({ x: 100, y: 150 }));
  f.advance(12000);
  await flush();
  assert.ok(Number.isFinite(f.last().coordinate.latitude));
  assert.ok(Number.isFinite(f.last().coordinate.longitude));
  assert.ok(Number.isFinite(before.latitude));
  f.actor.dispose();
});

test('reduced motion keeps an explicitly selected inspection semantically consistent', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.setReducedMotion(true);
  await flush();
  const venue = { id: 'pub', name: 'Chosen bar', ...f.unproject({ x: 240, y: 150 }) };
  f.actor.configure({ venues: [venue], selected: venue.id });
  await flush();
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, venue.id);
  assert.equal(f.last().frame, 0);
  assert.equal(f.last().lift, 0);
  f.actor.interact();
  assert.deepEqual(f.inspected, [venue.id]);
  f.actor.dispose();
});

async function poseFixture(mode: CompanionFrame['mode']) {
  if (mode === 'inspect') return inspectionFixture();
  const f = fixture();
  await f.actor.refresh();
  if (mode === 'walk') await f.actor.walkTo(f.unproject({ x: 110, y: 300 }));
  if (mode === 'run') {
    f.actor.cameraMoving();
    f.pan.x = -1000;
  }
  if (mode === 'jump' || mode === 'slide') {
    for (let i = 0; i < (mode === 'slide' ? 2 : 1); i++) {
      f.actor.cameraMoving();
      f.pan.x += 2000;
      f.actor.cameraSettled();
      await flush();
      if (mode === 'slide' && i === 0) f.advance(1100);
    }
    f.advance(400);
  }
  const taps = mode === 'wave' ? 1 : mode === 'flip' ? 2 : mode === 'balance' ? 3 : 0;
  for (let i = 0; i < taps; i++) f.actor.interact();
  if (taps) f.advance(300);
  assert.equal(f.last().mode, mode);
  return f;
}

for (const interruption of ['pause', 'reduce', 'pan', 'tap', 'hide', 'dispose'] as const) {
  test(`${interruption} interrupts every idle, walking, running, inspecting, greeting, trick, jump and slide pose consistently`, async () => {
    for (const mode of [
      'idle',
      'walk',
      'run',
      'inspect',
      'wave',
      'flip',
      'balance',
      'jump',
      'slide',
    ] as const) {
      const f = await poseFixture(mode);
      try {
        if (interruption === 'pause') {
          f.actor.togglePause();
          await flush();
          f.advance(1200);
          await flush();
          assert.equal(f.last().paused, true);
          assert.equal(f.last().mode, 'idle');
        }
        if (interruption === 'reduce') {
          f.actor.setReducedMotion(true);
          await flush();
          f.advance(1200);
          await flush();
          assert.equal(f.last().mode, 'idle');
          assert.equal(f.last().frame, 0);
        }
        if (interruption === 'pan') {
          f.actor.cameraMoving();
          assert.equal(f.last().mode, 'run');
          assert.equal(f.last().venue, undefined);
        }
        if (interruption === 'tap') {
          f.actor.interact();
          if (mode === 'inspect') assert.deepEqual(f.inspected, ['pub']);
          else if (mode === 'run') assert.equal(f.last().mode, 'run');
          else assert.ok(['wave', 'flip', 'balance'].includes(f.last().mode));
        }
        if (interruption === 'hide' || interruption === 'dispose') {
          if (interruption === 'hide') f.actor.setActive(false);
          else f.actor.dispose();
          const count = f.frames.length;
          f.actor.interact();
          f.actor.togglePause();
          f.actor.setZoom(18);
          f.advance(30000);
          await flush();
          assert.equal(f.frames.length, count);
          if (interruption === 'hide') {
            f.actor.setActive(true);
            await flush();
          }
        }
        if (interruption !== 'dispose')
          assert.equal(f.last().lift, 0, `${mode} retained lift after ${interruption}`);
        if (f.last().mode !== 'inspect') assert.equal(f.last().venue, undefined);
      } finally {
        f.actor.dispose();
      }
    }
  });
}

test('mixed gestures, selections, lifecycle events and preference changes preserve visible-state invariants', async () => {
  for (const seed of [7, 29, 105, 871]) {
    const f = fixture();
    await f.actor.refresh();
    let random = seed,
      active = true,
      reduced = false;
    const next = () => {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      return random;
    };
    for (let step = 0; step < 250; step++) {
      const action = next() % 11;
      if (action === 0) f.actor.interact();
      if (action === 1) f.actor.togglePause();
      if (action === 2) {
        f.pan.x += (next() % 1400) - 700;
        f.actor.cameraMoving();
      }
      if (action === 3) f.actor.cameraSettled();
      if (action === 4) await f.actor.walkTo(f.unproject({ x: next() % 400, y: next() % 500 }));
      if (action === 5) {
        reduced = !reduced;
        f.actor.setReducedMotion(reduced);
      }
      if (action === 6) {
        active = !active;
        f.actor.setActive(active);
      }
      if (action === 7) f.actor.setZoom(10 + (next() % 10));
      if (action === 8) {
        const venue = {
          id: 'pub',
          name: 'Pub ' + step,
          ...f.unproject({ x: 150 + (next() % 100), y: 120 + (next() % 100) }),
        };
        f.actor.configure({
          venues: [venue],
          selected: next() % 2 ? venue.id : undefined,
          bottomInset: next() % 2 ? 96 : 176,
        });
      }
      if (action === 9) f.actor.configure({ venues: [] });
      if (action === 10) await f.actor.refresh();
      const count = f.frames.length;
      f.advance(next() % 1200);
      await flush();
      if (!active)
        assert.equal(f.frames.length, count, `hidden actor drew at seed ${seed}, step ${step}`);
      const frame = f.last();
      assert.ok(
        Number.isFinite(frame.coordinate.latitude) && Number.isFinite(frame.coordinate.longitude),
      );
      assert.ok(Number.isInteger(frame.frame) && frame.frame >= 0 && frame.frame < 8);
      assert.ok(Number.isFinite(frame.lift) && frame.lift >= 0);
      if (frame.mode !== 'jump') assert.equal(frame.lift, 0);
      if (frame.mode === 'inspect') assert.ok(frame.venue);
      else assert.equal(frame.venue, undefined);
      if (active && frame.paused) assert.equal(frame.mode, 'idle');
      if (active && reduced) {
        assert.ok(['idle', 'inspect'].includes(frame.mode));
        assert.equal(frame.frame, 0);
        assert.equal(frame.lift, 0);
      }
    }
    f.actor.dispose();
  }
});

test('a late refresh cannot erase an inspection that completed during native projection', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.configure({ venues: [{ id: 'pub', name: 'Pub', ...f.unproject({ x: 240, y: 150 }) }] });
  f.advance(1000);
  await flush();
  const project = f.adapter.project;
  let release!: (point: { x: number; y: number }) => void;
  f.adapter.project = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const refreshing = f.actor.refresh();
  f.advance(7000);
  assert.equal(f.last().mode, 'inspect');
  release(f.project(f.last().coordinate));
  await refreshing;
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, 'pub');
  f.adapter.project = project;
  f.actor.dispose();
});

test('selection interrupts a glass trick immediately and refreshes preserve the sprint', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.interact();
  f.actor.interact();
  const venue = { id: 'pub', name: 'Pub', ...f.unproject({ x: 240, y: 150 }) };
  f.actor.configure({ venues: [venue], selected: venue.id });
  for (let i = 0; i < 3; i++) {
    await f.actor.refresh();
    f.advance(200);
    assert.ok(['run', 'inspect'].includes(f.last().mode));
  }
  f.advance(150);
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, 'pub');
  f.actor.dispose();
});

test('selection takes priority over every pose without an idle wait or stale bubble', async () => {
  for (const mode of [
    'idle',
    'walk',
    'run',
    'inspect',
    'wave',
    'flip',
    'balance',
    'jump',
    'slide',
  ] as const) {
    const f = await poseFixture(mode);
    const venue = { id: 'chosen', name: 'Chosen bar', ...f.unproject({ x: 240, y: 150 }) };
    f.actor.configure({ venues: [venue], selected: venue.id });
    assert.equal(f.last().mode, 'run', mode);
    assert.equal(f.last().venue, undefined, mode);
    assert.equal(f.last().lift, 0, mode);
    if (mode === 'run') f.actor.cameraSettled();
    await flush();
    f.advance(750);
    assert.equal(f.last().mode, 'inspect', mode);
    assert.equal(f.last().venue?.id, venue.id, mode);
    f.actor.dispose();
  }
});

test('rapid selections redirect a sprint immediately to the latest bar', async () => {
  const f = fixture();
  await f.actor.refresh();
  const a = { id: 'a', name: 'First', ...f.unproject({ x: 100, y: 120 }) };
  const b = { id: 'b', name: 'Second', ...f.unproject({ x: 290, y: 280 }) };
  f.actor.configure({ venues: [a, b], selected: a.id });
  await flush();
  f.advance(50);
  const position = f.last().coordinate;
  f.actor.configure({ venues: [a, b], selected: b.id });
  assert.deepEqual(f.last().coordinate, position);
  await flush();
  f.advance(750);
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, b.id);
});

test('a delayed native response for an old selection cannot override the latest sprint', async () => {
  const f = fixture();
  await f.actor.refresh();
  const a = { id: 'a', name: 'First', ...f.unproject({ x: 100, y: 120 }) };
  const b = { id: 'b', name: 'Second', ...f.unproject({ x: 290, y: 280 }) };
  let release!: (point: { x: number; y: number }) => void;
  f.adapter.project = (coordinate) =>
    coordinate === a
      ? new Promise((resolve) => {
          release = resolve;
        })
      : f.project(coordinate);
  f.actor.configure({ venues: [a, b], selected: a.id });
  await flush();
  f.actor.configure({ venues: [a, b], selected: b.id });
  await flush();
  f.advance(750);
  assert.equal(f.last().venue?.id, b.id);
  release(f.project(a));
  await flush();
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, b.id);
});

test('selected-bar pursuit moves even while the camera is still moving', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.cameraMoving();
  const venue = { id: 'pub', name: 'Pub', ...f.unproject({ x: 290, y: 120 }) };
  const destination = companionInspectionPoint(
    f.project(venue),
    companionRect(f.size),
    f.last().spriteSize,
  )!;
  const remaining = () =>
    Math.hypot(
      f.project(f.last().coordinate).x - destination.x,
      f.project(f.last().coordinate).y - destination.y,
    );
  const before = remaining();
  f.actor.configure({ venues: [venue], selected: venue.id });
  f.advance(100);
  await flush();
  assert.equal(f.last().mode, 'run');
  assert.ok(remaining() < before - 40);
  f.actor.cameraSettled();
  await flush();
  f.advance(750);
  assert.equal(f.last().venue?.id, venue.id);
});

test('a pending selection waits for its marker instead of walking to another bar', async () => {
  const f = fixture();
  await f.actor.refresh();
  const other = { id: 'other', name: 'Other', ...f.unproject({ x: 270, y: 150 }) };
  f.actor.configure({ venues: [other], selected: 'chosen' });
  await flush();
  const position = f.last().coordinate;
  f.advance(1000);
  await flush();
  assert.deepEqual(f.last().coordinate, position);
  assert.equal(f.last().venue, undefined);
  assert.equal(f.last().mode, 'idle');
  const chosen = { id: 'chosen', name: 'Chosen', ...f.unproject({ x: 120, y: 140 }) };
  f.actor.configure({ venues: [other, chosen], selected: chosen.id });
  await flush();
  f.advance(750);
  assert.equal(f.last().venue?.id, chosen.id);
});

test('an edge selection is approached quickly without pointing from too far away', async () => {
  const f = fixture();
  await f.actor.refresh();
  const venue = { id: 'edge', name: 'Edge bar', ...f.unproject({ x: 395, y: 150 }) };
  const before = f.project(f.last().coordinate).x;
  f.actor.configure({ venues: [venue], selected: venue.id });
  await flush();
  assert.equal(f.last().mode, 'run');
  f.advance(750);
  await flush();
  assert.ok(f.project(f.last().coordinate).x > before + 100);
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  assert.equal(f.last().mode, 'idle');
  assert.equal(f.last().venue, undefined);
  // Once the camera brings the pill into reach, finish the real inspection.
  f.actor.cameraMoving();
  f.pan.x = -120;
  f.actor.cameraSettled();
  await flush();
  f.advance(750);
  assert.equal(f.last().venue?.id, venue.id);
});

test('selecting a bar respects an explicit pause and pursues promptly after resuming', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.togglePause();
  const venue = { id: 'pub', name: 'Pub', ...f.unproject({ x: 240, y: 150 }) };
  f.actor.configure({ venues: [venue], selected: venue.id });
  await flush();
  f.advance(1000);
  assert.equal(f.last().mode, 'idle');
  assert.equal(f.last().paused, true);
  f.actor.togglePause();
  f.advance(500);
  await flush();
  assert.equal(f.last().mode, 'run');
  f.advance(750);
  assert.equal(f.last().venue?.id, venue.id);
});

test('resuming during a zero-sized layout clears cancelled native work and can roam afterward', async () => {
  const f = fixture();
  await f.actor.refresh();
  const project = f.adapter.project;
  let release!: (point: { x: number; y: number }) => void;
  f.adapter.project = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  f.advance(1000);
  await flush();
  f.actor.setActive(false);
  f.size.width = 0;
  f.size.height = 0;
  f.actor.setActive(true);
  f.adapter.project = project;
  f.size.width = 400;
  f.size.height = 500;
  release({ x: -999999, y: -999999 });
  await flush();
  f.advance(1000);
  await flush();
  assert.equal(f.last().mode, 'walk');
  f.actor.dispose();
});

test('clock adjustments never select a frame outside the sprite atlas', async () => {
  for (const mode of ['walk', 'flip', 'balance', 'jump', 'slide'] as const) {
    const f = await poseFixture(mode);
    f.advance(-5000);
    assert.ok(Number.isInteger(f.last().frame) && f.last().frame >= 0 && f.last().frame < 8);
    assert.ok(Number.isFinite(f.last().lift));
    f.actor.dispose();
  }
});

test('a CSS zoom finishes before recovery begins, and a lost zoom-end event cannot trap running forever', async () => {
  for (const release of ['end', 'lost', 'background'] as const) {
    const f = fixture();
    await f.actor.refresh();
    f.actor.cameraAnimationStarted();
    f.pan.x = -2000;
    f.advance(400);
    await flush();
    assert.equal(f.last().mode, 'run');
    if (release === 'end') f.actor.cameraSettled();
    else if (release === 'lost') f.advance(1600);
    else {
      f.actor.setActive(false);
      f.actor.setActive(true);
    }
    await flush();
    f.advance(1100);
    await flush();
    assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
    assert.notEqual(f.last().mode, 'run');
    f.actor.dispose();
  }
});

test('an initial native projection rejection retries without requiring another camera event', async () => {
  const f = fixture(),
    unproject = f.adapter.unproject;
  f.adapter.unproject = () => {
    throw new Error('Not ready yet');
  };
  await f.actor.refresh();
  assert.equal(f.frames.length, 0);
  f.adapter.unproject = unproject;
  f.advance(300);
  await flush();
  assert.equal(f.last().mode, 'idle');
  f.actor.dispose();
});

for (const interruption of [
  'pause',
  'background',
  'reduced motion',
  'layout',
  'projection failure',
] as const) {
  test(`a selected sprint survives ${interruption} and still reaches the chosen bar`, async () => {
    const f = fixture();
    await f.actor.refresh();
    const chosen = { id: 'chosen', name: 'Chosen', ...f.unproject({ x: 290, y: 140 }) };
    const other = { id: 'other', name: 'Other', ...f.unproject({ x: 110, y: 200 }) };
    f.actor.configure({ venues: [other, chosen], selected: chosen.id });
    await flush();
    f.advance(50);
    assert.equal(f.last().mode, 'run');
    if (interruption === 'pause') {
      f.actor.togglePause();
      f.advance(1000);
      f.actor.togglePause();
      f.advance(500);
    }
    if (interruption === 'background') {
      f.actor.setActive(false);
      f.advance(1000);
      f.actor.setActive(true);
    }
    if (interruption === 'reduced motion') f.actor.setReducedMotion(true);
    if (interruption === 'layout') {
      f.size.width = 0;
      f.advance(50);
      f.size.width = 400;
      await f.actor.refresh();
    }
    if (interruption === 'projection failure') {
      const project = f.adapter.project;
      f.adapter.project = () => {
        throw new Error('Temporary native bridge failure');
      };
      await f.actor.refresh();
      f.adapter.project = project;
      f.advance(300);
    }
    await flush();
    f.advance(750);
    await flush();
    assert.equal(f.last().mode, 'inspect');
    assert.equal(f.last().venue?.id, chosen.id);
    if (interruption === 'reduced motion') {
      assert.equal(f.last().frame, 0);
      assert.equal(f.last().lift, 0);
    }
  });
}

test('resizing the selected inspection realigns with that bar instead of a nearby one', async () => {
  const f = fixture();
  await f.actor.refresh();
  const chosen = { id: 'chosen', name: 'Chosen', ...f.unproject({ x: 290, y: 140 }) };
  const other = { id: 'other', name: 'Other', ...f.unproject({ x: 110, y: 200 }) };
  f.actor.configure({ venues: [other, chosen], selected: chosen.id });
  await flush();
  f.advance(750);
  f.actor.setZoom(18);
  await f.actor.refresh();
  f.advance(750);
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, chosen.id);
});

test('a map tap during an offscreen return runs to the new destination instead of walking from outside', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.cameraMoving();
  f.pan.x = 2000;
  f.actor.cameraSettled();
  await flush();
  f.advance(100);
  const target = { x: 120, y: 220 };
  await f.actor.walkTo(f.unproject(target));
  assert.equal(f.last().mode, 'run');
  assert.equal(f.last().lift, 0);
  f.advance(750);
  assert.ok(
    Math.hypot(
      f.project(f.last().coordinate).x - target.x,
      f.project(f.last().coordinate).y - target.y,
    ) < 0.01,
  );
  assert.equal(f.last().mode, 'idle');
});

test('venue updates at the end of a pan cannot cancel the only offscreen recovery', async () => {
  const f = fixture();
  const venue = { id: 'pub', name: 'Pub', ...f.unproject({ x: 240, y: 150 }) };
  f.actor.configure({ venues: [venue] });
  await flush();
  f.actor.cameraMoving();
  f.pan.x = 2000;
  f.actor.cameraSettled();
  // Rendering the newly visible marker groups invalidates the first projection.
  f.actor.configure({ venues: [] });
  await flush();
  assert.equal(f.last().mode, 'jump');
  f.advance(1100);
  assert.ok(companionInside(f.project(f.last().coordinate), companionRect(f.size)));
  assert.equal(f.last().mode, 'idle');
});

test('a hidden map cannot keep a journey or reclaim a page companion operation', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.configure({ venues: [{ id: 'pub', name: 'Pub', ...f.unproject({ x: 270, y: 170 }) }] });
  f.advance(1000);
  await flush();
  assert.equal(f.last().mode, 'walk');
  f.behavior.navigate('list', 1);
  f.advance(50);
  await flush();
  assert.equal(f.behavior.getSnapshot().owner, 'list');
  assert.equal(f.last().mode, 'idle');
  const at = f.last().coordinate;
  f.advance(3000);
  await flush();
  assert.deepEqual(f.last().coordinate, at);
  assert.equal(f.behavior.getSnapshot().owner, 'list');
});

test('a bar selected during a tab flight is approached promptly after arrival', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.behavior.navigate('map', 9);
  const bar = { id: 'chosen', name: 'Chosen', ...f.unproject({ x: 270, y: 170 }) };
  f.actor.configure({ venues: [bar], selected: bar.id });
  await flush();
  assert.equal(f.behavior.getSnapshot().phase, 'navigating');
  f.advance(800);
  await flush();
  assert.equal(f.last().mode, 'run');
  f.advance(750);
  await flush();
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, bar.id);
});

test('selecting a bar during a throw waits for landing without losing the drag release', async () => {
  const f = fixture();
  await f.actor.refresh();
  f.actor.beginDrag();
  await flush();
  const bar = { id: 'chosen', name: 'Chosen', ...f.unproject({ x: 270, y: 170 }) };
  f.actor.configure({ venues: [bar], selected: bar.id });
  assert.equal(f.behavior.getSnapshot().phase, 'dragging');
  f.actor.endDrag({ x: 0, y: 0 });
  for (let i = 0; i < 150 && f.last().mode !== 'inspect'; i++) {
    f.advance(50);
    await flush();
  }
  assert.equal(f.last().mode, 'inspect');
  assert.equal(f.last().venue?.id, bar.id);
});

test('map transport boards on water, preserves inspection and tricks, then disembarks on land', async () => {
  const f = fixture();
  let kind: 'water' | 'land' | 'bridge' = 'water';
  f.adapter.terrain = async () => ({ kind, clearance: 1000 });
  await f.actor.refresh();
  await flush();
  f.advance(250);
  await flush();
  assert.equal(f.last().mode, 'board');
  f.advance(350);
  await flush();
  assert.equal(f.last().mode, 'boat');
  const bar = { id: 'harbor', name: 'Harbor bar', ...f.unproject({ x: 240, y: 180 }) };
  f.actor.configure({ venues: [bar], selected: bar.id });
  await flush();
  f.advance(750);
  await flush();
  assert.equal(f.last().mode, 'boat-inspect');
  assert.equal(f.last().venue?.id, bar.id);
  f.actor.react('flip');
  assert.equal(f.last().mode, 'boat-flip');
  f.advance(1600);
  await flush();
  kind = 'land';
  f.advance(150);
  await flush();
  f.advance(200);
  await flush();
  assert.equal(f.last().mode, 'disembark');
  f.advance(300);
  await flush();
  assert.ok(!f.last().mode.startsWith('boat'));
});

test('bridge geometry wins over the water underneath and reduced motion keeps the boat static', async () => {
  const f = fixture();
  let bridge = false;
  f.adapter.terrain = async () => ({ kind: bridge ? 'bridge' : 'water', clearance: 1000 });
  await f.actor.refresh();
  await flush();
  f.advance(250);
  await flush();
  f.actor.setReducedMotion(true);
  f.advance(350);
  await flush();
  assert.equal(f.last().mode, 'boat');
  assert.equal(f.last().frame, 0);
  bridge = true;
  f.advance(150);
  await flush();
  assert.equal(f.last().mode, 'idle');
});

test('late terrain reads cannot board a hidden map or replace a grabbed avatar', async () => {
  const f = fixture();
  let finish!: (sample: { kind: 'water'; clearance: number }) => void;
  f.adapter.terrain = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await f.actor.refresh();
  await flush();
  f.behavior.navigate('list', 1);
  finish({ kind: 'water', clearance: 1000 });
  await flush();
  assert.notEqual(f.last().mode, 'board');
  f.behavior.enter('map');
  f.advance(250);
  await flush();
  f.actor.beginDrag();
  await flush();
  finish({ kind: 'water', clearance: 1000 });
  await flush();
  assert.equal(f.last().mode, 'wave');
  assert.equal(f.behavior.getSnapshot().phase, 'dragging');
});

test('stationary drops can use all four map corners and survive layout refreshes without returning inward', async () => {
  const f = fixture();
  await f.actor.refresh();
  for (const target of [
    { x: 5, y: 12 },
    { x: 395, y: 15 },
    { x: 395, y: 495 },
    { x: 5, y: 495 },
  ]) {
    f.actor.beginDrag();
    await flush();
    const from = f.project(f.last().coordinate);
    f.actor.dragBy({ x: target.x - from.x, y: target.y - from.y });
    f.actor.endDrag({ x: 0, y: 0 });
    await flush();
    f.advance(1000);
    await flush();
    await f.actor.refresh();
    const actual = f.project(f.last().coordinate);
    assert.ok(Math.hypot(actual.x - target.x, actual.y - target.y) < 0.01);
    assert.equal(f.last().mode, 'idle');
  }
});

test('map taps near the canvas edge are reached exactly instead of clamping to the roaming area', async () => {
  const f = fixture();
  await f.actor.refresh();
  await f.actor.walkTo(f.unproject({ x: 390, y: 480 }));
  f.advance(12000);
  await flush();
  const actual = f.project(f.last().coordinate);
  assert.ok(Math.hypot(actual.x - 390, actual.y - 480) < 0.01);
});

test('manually moving Gaute cancels an old selected-bar pursuit and leaves him at the drop', async () => {
  const f = fixture();
  const bar = { id: 'selected', name: 'Selected', ...f.unproject({ x: 270, y: 160 }) };
  f.actor.configure({ venues: [bar], selected: bar.id });
  await flush();
  f.advance(750);
  await flush();
  assert.equal(f.last().mode, 'inspect');
  f.actor.beginDrag();
  await flush();
  const from = f.project(f.last().coordinate);
  f.actor.dragBy({ x: 8 - from.x, y: 480 - from.y });
  f.actor.endDrag({ x: 0, y: 0 });
  await flush();
  f.advance(1000);
  await flush();
  const actual = f.project(f.last().coordinate);
  assert.ok(Math.hypot(actual.x - 8, actual.y - 480) < 0.01);
  assert.equal(f.last().mode, 'idle');
});

test('returning to the map restores one frozen geographic landing while navigation owns motion', async () => {
  const f = fixture();
  const coordinate = f.unproject({ x: 270, y: 240 });
  f.behavior.navigate('map', 70, null);
  const frames: CompanionFrame[] = [];
  const restored = new MapCompanion(
    f.adapter,
    (frame) => frames.push(frame),
    () => 10000,
    f.behavior,
    coordinate,
  );
  actors.add(restored);
  await restored.refresh();
  assert.deepEqual(frames.at(-1)?.coordinate, coordinate);
  assert.equal(frames.at(-1)?.mode, 'idle');
  restored.advance(15000);
  assert.deepEqual(frames.at(-1)?.coordinate, coordinate);
  assert.equal(f.behavior.getSnapshot().phase, 'navigating');
});

test('a changed city chooses an interior arrival instead of an offscreen spawn or edge jump', async () => {
  const f = fixture();
  f.behavior.navigate('map', 71, null);
  const frames: CompanionFrame[] = [];
  const restored = new MapCompanion(
    f.adapter,
    (frame) => frames.push(frame),
    () => 10000,
    f.behavior,
    f.unproject({ x: -10000, y: -10000 }),
  );
  actors.add(restored);
  await restored.refresh();
  const point = f.project(frames.at(-1)!.coordinate);
  assert.ok(point.x > 100 && point.x < 300);
  assert.ok(point.y > 100 && point.y < 400);
  assert.equal(frames.at(-1)?.mode, 'idle');
  assert.equal(f.behavior.getSnapshot().phase, 'navigating');
});
