import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelMotion,
  installMotion,
  stepMotion,
  type Leg,
  type MotionCommand,
  type MotionRuntime,
  SurfaceRegistry,
  type SurfaceSource,
  type SurfaceBatch,
} from '@gaute/companion-engine';

const bounds = { left: 24, right: 390, top: 140, bottom: 800 };
const leg: Leg = {
  mode: 'jump',
  from: { x: 100, y: 800 },
  to: { x: 200, y: 600 },
  duration: 800,
  arc: 40,
  facing: 1,
  surfaceId: 'card',
};
const command: MotionCommand = {
  id: 1,
  generation: 0,
  leg,
  from: { point: leg.from },
  to: { point: leg.to, baseline: 4200 },
};

test('a floor-to-card jump does not attach its floor origin to the scrolling destination', () => {
  const runtime = installMotion({ generation: 0 }, command);
  // Scrolling after JS planned the jump changes the card, never the floor.
  const start = stepMotion(runtime, leg.from, 4500, 0, bounds, []);
  assert.deepEqual(start.point, leg.from);
  const halfway = stepMotion(start.runtime, start.point, 4500, 400, bounds, []);
  assert.deepEqual(halfway.point, { x: 150, y: 510 });
  const finish = stepMotion(halfway.runtime, halfway.point, 4500, 400, bounds, []);
  assert.deepEqual(finish.point, { x: 200, y: 300 });
  assert.equal(finish.completed, 1);
  const standing = stepMotion(finish.runtime, finish.point, 4540, 16, bounds, []);
  assert.deepEqual(standing.point, { x: 200, y: 260 });
  assert.equal(standing.completed, undefined);
});

test('a canceled native operation rejects a delayed JS movement command', () => {
  const runtime = cancelMotion(installMotion({ generation: 0 }, command));
  assert.equal(installMotion(runtime, command), runtime);
  assert.deepEqual(stepMotion(runtime, { x: 200, y: 500 }, 8000, 16, bounds, []).point, {
    x: 200,
    y: 500,
  });
});

test('repeated layout cancellations cannot subtract the same scroll shift again', () => {
  let runtime: MotionRuntime = {
    generation: 0,
    support: { point: { x: 200, y: 600 }, baseline: 4200 },
  };
  const displayed = stepMotion(runtime, { x: 200, y: 600 }, 4500, 16, bounds, []);
  assert.equal(displayed.point.y, 300);
  runtime = cancelMotion(displayed.runtime);
  runtime = cancelMotion(runtime);
  const canceled = stepMotion(runtime, displayed.point, 4500, 16, bounds, []);
  assert.equal(canceled.point.y, 300);
});

test('a support scrolling above the content plane recovers natively while JS is blocked', () => {
  let runtime: MotionRuntime = {
    generation: 0,
    support: { point: { x: 200, y: 300 }, baseline: 4200 },
  };
  let point = { x: 200, y: 300 };
  const platforms = [{ id: 'next', rect: { left: 20, right: 395, top: 600, bottom: 790 } }];
  let recovered = false;
  for (let i = 0; i < 250; i++) {
    const frame = stepMotion(runtime, point, 6000, 16, bounds, platforms);
    runtime = frame.runtime;
    point = frame.point;
    recovered ||= !!frame.recovered;
    assert.ok(point.y >= bounds.top, 'the search header is outside the native plane');
    assert.ok(point.y <= bounds.bottom);
  }
  assert.equal(recovered, true);
  assert.equal(point.y, 600);
  assert.equal(runtime.generation, 1);
  assert.equal(runtime.falling, undefined);
  assert.equal(runtime.support?.baseline, undefined);
});

test('native completion and inspection use the same scroll anchor without a React handoff', () => {
  const runtime = installMotion(
    { generation: 0 },
    {
      ...command,
      from: { point: { x: 100, y: 600 }, baseline: 4200 },
      leg: { ...leg, mode: 'walk', from: { x: 100, y: 600 }, arc: 0 },
    },
  );
  const completed = stepMotion(runtime, { x: 100, y: 500 }, 4300, 800, bounds, []);
  const idle = stepMotion(completed.runtime, completed.point, 4300, 16, bounds, []);
  assert.equal(completed.completed, command.id);
  assert.deepEqual(completed.point, { x: 200, y: 500 });
  assert.deepEqual(idle.point, completed.point);
  assert.deepEqual(stepMotion(idle.runtime, idle.point, 4350, 16, bounds, []).point, {
    x: 200,
    y: 450,
  });
});

test('the native world measures one batch and discards sources unmounted during it', async () => {
  const registry = new SurfaceRegistry();
  let calls = 0;
  let release!: (values: Awaited<ReturnType<SurfaceBatch>>) => void;
  const batch: SurfaceBatch = (sources) => {
    calls++;
    assert.equal(sources.length, 3);
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const sources: SurfaceSource[] = Array.from({ length: 3 }, (_, i) => ({
    scope: () => 'prices',
    batch,
    measure: () => {
      throw new Error('individual native round trip');
    },
  }));
  const unregister = sources.map((source) => registry.register(source));
  const pending = registry.read('prices');
  await Promise.resolve();
  unregister[1]();
  release(
    sources.map((_, i) => ({
      id: String(i),
      rect: { left: 20, right: 390, top: 200 + i * 150, bottom: 300 + i * 150 },
    })),
  );
  const measured = await pending;
  assert.equal(calls, 1);
  assert.deepEqual(
    measured.map((surface) => surface.id),
    ['0', '2'],
  );
});

test('an unavailable native batch is bounded without losing independent surfaces', async () => {
  const registry = new SurfaceRegistry();
  const batch: SurfaceBatch = () => new Promise(() => {});
  registry.register({ scope: () => 'prices', batch, measure: () => undefined });
  registry.register({ scope: () => 'prices', measure: () => ({ id: 'fixed', rect: bounds }) });
  assert.deepEqual(
    (await registry.read('prices', 5)).map((surface) => surface.id),
    ['fixed'],
  );
});

test('overlapping list measurements share one native batch and one timeout', async (t) => {
  const registry = new SurfaceRegistry();
  let calls = 0;
  let timers = 0;
  const setTimer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (...args: Parameters<typeof setTimeout>) => {
    timers++;
    return setTimer(...args);
  });
  const batch: SurfaceBatch = async (sources) => {
    calls++;
    return sources.map((_, index) => ({
      id: String(index),
      rect: { left: 20, right: 370, top: index * 10, bottom: index * 10 + 5 },
    }));
  };
  for (let i = 0; i < 500; i++)
    registry.register({ scope: () => 'list', batch, measure: () => undefined });
  const results = await Promise.all(Array.from({ length: 20 }, () => registry.read('list')));
  assert.equal(calls, 1);
  assert.equal(timers, 1);
  assert.ok(results.every((result) => result === results[0] && result.length === 500));
  await registry.read('list');
  assert.equal(calls, 2, 'A later request must measure current geometry');
});

test('layout changes coalesce into one follow-up with the newest mounted sources', async () => {
  const registry = new SurfaceRegistry();
  let calls = 0;
  const releases: (() => void)[] = [];
  const batch: SurfaceBatch = (sources) => {
    calls++;
    return new Promise((resolve) =>
      releases.push(() =>
        resolve(
          sources.map((_, index) => ({
            id: String(index),
            rect: { left: 20, right: 370, top: index * 10, bottom: index * 10 + 5 },
          })),
        ),
      ),
    );
  };
  const source = () => ({ scope: () => 'list', batch, measure: () => undefined });
  const remove = registry.register(source());
  const original = registry.read('list');
  await Promise.resolve();
  const followups = [];
  for (let i = 0; i < 20; i++) {
    registry.register(source());
    followups.push(registry.read('list'));
  }
  remove();
  assert.equal(calls, 1, 'Do not enqueue a native batch per layout revision');
  releases.shift()!();
  assert.deepEqual(await original, [], 'Unmounted sources cannot be returned');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(calls, 2);
  releases.shift()!();
  const results = await Promise.all(followups);
  assert.ok(results.every((result) => result === results[0] && result.length === 20));
});
