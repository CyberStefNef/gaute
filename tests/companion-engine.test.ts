import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CompanionEngine,
  SurfaceRegistry,
  rebaseScrollSurfaces,
  createScrollHandlers,
  isUserScroll,
  scrollAttachmentShift,
  idleScrollGesture,
  stepScrollGesture,
  scrollGestureAction,
  type ScrollActivity,
  sampleLeg,
  isOnTop,
  launchThrow,
  stepThrow,
  stepGlide,
  scrollRescueMode,
  scrollRecoveryRegion,
  stepScrollRecovery,
  stepScrollLanding,
  scrollLandingSurface,
  type Surface,
  type SurfaceSource,
} from '@gaute/companion-engine';
import { attachPointerDrag } from '@gaute/companion-engine/web';
import { gauteRoamBounds } from '../src/lib/gaute-roaming';

const bounds = { left: 28, right: 362, top: 120, bottom: 748 };

test('observing restored scroll offsets does not carry an avatar standing on the viewport floor', () => {
  assert.equal(scrollAttachmentShift(0, 0, 800, 0), 0);
  assert.equal(scrollAttachmentShift(0, 3, 800, 600), 0);
  assert.equal(scrollAttachmentShift(2, 3, 800, 600), 0);
  assert.equal(scrollAttachmentShift(3, 3, 800, 600), 200);
  assert.equal(scrollAttachmentShift(3, 3, 500, 600), -100);
});

test('native scroll events can trigger both rescue modes before any surface is measured', async () => {
  let now = 1000;
  const value = <T>(initial: T) => {
    let current = initial;
    return {
      get: () => current,
      set: (next: T) => {
        current = next;
      },
    };
  };
  const offset = value(0);
  const activity = value<ScrollActivity>({ owner: 'list', until: 0 });
  const handlers = createScrollHandlers('list', offset, activity, () => now);
  const registry = new SurfaceRegistry();
  const detach = registry.registerScroll('list', { offset, activity });
  assert.deepEqual(await registry.read('list'), []);
  const source = registry.getScroll('list')!;
  // Offset restoration has no drag event and must not launch a rescue.
  handlers.onScroll({ nativeEvent: { contentOffset: { y: 400 } } });
  assert.equal(isUserScroll(source.activity?.get(), 'list', now), false);
  handlers.begin();
  let before = source.offset.get();
  now += 16;
  handlers.onScroll({ nativeEvent: { contentOffset: { y: 600 } } });
  assert.equal(isUserScroll(source.activity?.get(), 'list', now), true);
  assert.equal(
    scrollRescueMode(
      (source.offset.get() - before) / 0.016,
      Math.abs(source.offset.get() - before),
    ),
    'parachute',
  );
  // Momentum can start after the original drag activity has expired.
  now += 500;
  handlers.begin();
  before = source.offset.get();
  now += 16;
  handlers.onScroll({ nativeEvent: { contentOffset: { y: 400 } } });
  assert.equal(isUserScroll(source.activity?.get(), 'list', now), true);
  assert.equal(
    scrollRescueMode(
      (source.offset.get() - before) / 0.016,
      Math.abs(source.offset.get() - before),
    ),
    'rocket',
  );
  assert.equal(isUserScroll(source.activity?.get(), 'tonight', now), false);
  detach();
  assert.equal(registry.getScroll('list'), undefined);
});

test('scroll observation survives virtualized surface removal and stays scoped to its page', () => {
  const registry = new SurfaceRegistry();
  const list = { offset: { get: () => 100 } };
  const tonight = { offset: { get: () => 0 } };
  const detachList = registry.registerScroll('list', list);
  const detachSurface = registry.register({ scope: () => 'list', measure: () => undefined });
  const detachTonight = registry.registerScroll('tonight', tonight);
  detachSurface();
  assert.equal(registry.getScroll('list'), list);
  assert.equal(registry.getScroll('tonight'), tonight);
  const replacement = { offset: { get: () => 200 } };
  const detachReplacement = registry.registerScroll('list', replacement);
  detachList();
  assert.equal(registry.getScroll('list'), replacement);
  detachTonight();
  assert.equal(registry.getScroll('list'), replacement);
  detachReplacement();
  assert.equal(registry.getScroll('list'), undefined);
  const detachRemount = registry.registerScroll('list', list);
  detachReplacement();
  assert.equal(registry.getScroll('list'), list);
  detachRemount();
});

test('delayed scroll measurements share one live baseline without applying movement twice', () => {
  let reads = 0;
  const offset = {
    get: () => {
      reads++;
      return 180;
    },
  };
  const activity = { get: () => ({ owner: 'list', until: 1000 }) };
  const measured = [
    {
      id: 'early',
      rect: { left: 30, right: 350, top: 300, bottom: 400 },
      scroll: { offset, baseline: 100, activity },
    },
    {
      id: 'late',
      rect: { left: 30, right: 350, top: 250, bottom: 350 },
      scroll: { offset, baseline: 150, activity },
    },
    { id: 'fixed', rect: { left: 30, right: 350, top: 100, bottom: 150 } },
  ];
  const surfaces = rebaseScrollSurfaces(measured);
  assert.equal(reads, 1);
  assert.equal(surfaces[0].rect.top, 220);
  assert.deepEqual(surfaces[0].rect, surfaces[1].rect);
  assert.equal(surfaces[0].scroll?.baseline, 180);
  assert.equal(surfaces[0].scroll?.activity, activity);
  assert.equal(surfaces[2], measured[2]);
  assert.equal(measured[0].rect.top, 300);
  const engine = new CompanionEngine();
  const plan = engine.plan({ x: 100, y: 220 }, bounds, surfaces, { intent: 'rest' });
  assert.equal(plan?.surface?.id, 'early');
  assert.equal(plan?.leg.mode, 'idle');
  assert.deepEqual(rebaseScrollSurfaces(surfaces), surfaces);
});

test('page bounds use the full viewport with room for the avatar and system insets', () => {
  const mobile = gauteRoamBounds(390, 844, 60, 60);
  const desktop = gauteRoamBounds(1440, 900, 60, 60);
  assert.equal(mobile.left, 24);
  assert.equal(mobile.right, 366);
  assert.equal(mobile.top, 148);
  assert.equal(mobile.bottom, 776);
  assert.equal(desktop.left, 24);
  assert.equal(desktop.right, 1416);
  const outsideCards = { x: 40, y: desktop.bottom };
  const rest = new CompanionEngine().plan(
    outsideCards,
    desktop,
    [{ id: 'centered-card', rect: { left: 360, right: 1080, top: 300, bottom: 700 } }],
    { intent: 'rest' },
  );
  assert.deepEqual(rest?.leg.to, outsideCards);
});

test('sustained flight rises from the bottom into a safe middle corridor', () => {
  for (const mode of ['parachute', 'rocket'] as const) {
    for (const startX of [bounds.left, bounds.right]) {
      let point = { x: startX, y: bounds.bottom, vx: 0, vy: mode === 'parachute' ? 18 : -35 };
      const region = scrollRecoveryRegion(point, bounds);
      const positions: { x: number; y: number }[] = [];
      for (let age = 16; age <= 60_000; age += 16) {
        const next = stepScrollRecovery(point, region, bounds, age, 16, mode);
        assert.ok(Math.abs(next.y - point.y) <= 180 * 0.016 + 0.001);
        assert.ok(Math.abs(next.x - point.x) <= 65 * 0.016 + 0.001);
        assert.ok(next.x >= bounds.left && next.x <= bounds.right);
        if (age > 4000) {
          assert.ok(next.y > bounds.top + 40 && next.y < bounds.bottom - 100);
          assert.ok(next.x >= region.left - 24 && next.x <= region.right + 24);
          positions.push(next);
        }
        point = next;
      }
      assert.ok(
        Math.max(...positions.map((p) => p.x)) - Math.min(...positions.map((p) => p.x)) > 40,
      );
      assert.ok(
        Math.max(...positions.map((p) => p.y)) - Math.min(...positions.map((p) => p.y)) > 40,
      );
    }
  }
});

test('flight preserves momentum through direction changes and frame timing differences', () => {
  const initial = { x: 180, y: 460, vx: 30, vy: 35 };
  const region = scrollRecoveryRegion(initial, bounds);
  const reversed = stepScrollRecovery(initial, region, bounds, 3000, 16, 'rocket');
  assert.ok(reversed.vy > 0 && reversed.vy < initial.vy);
  assert.ok(reversed.x > initial.x && reversed.y > initial.y);
  const simulate = (dt: number) => {
    let body = initial;
    for (let age = dt; age <= 8000; age += dt)
      body = stepScrollRecovery(body, region, bounds, age, dt, 'parachute');
    return body;
  };
  const slow = simulate(32),
    fast = simulate(8);
  assert.ok(Math.hypot(slow.x - fast.x, slow.y - fast.y) < 1);
});

test('landing carries flight momentum into a damped stop on the ledge', () => {
  const target = { x: 110, y: 530 };
  let body = { x: 100, y: 450, vx: 40, vy: -80 };
  body = stepScrollLanding(body, target, 16);
  assert.ok(body.y < 450 && body.vy < 0);
  for (let i = 0; i < 150; i++) body = stepScrollLanding(body, target, 16);
  assert.ok(Math.hypot(body.x - target.x, body.y - target.y) < 1);
  assert.ok(Math.hypot(body.vx, body.vy) < 1);
});

test('scroll landing ignores distant pills and ledges outside the content bounds', () => {
  const origin = { x: 190, y: 430 };
  const distant = { id: 'distant-pill', rect: { left: 280, right: 350, top: 438, bottom: 460 } };
  const local = { id: 'card', rect: { left: 40, right: 350, top: 510, bottom: 700 } };
  const above = { id: 'above', rect: { left: 40, right: 350, top: 390, bottom: 420 } };
  assert.equal(scrollLandingSurface(origin, bounds, [distant, local], 'parachute')?.id, 'card');
  assert.equal(scrollLandingSurface(origin, bounds, [above, local], 'rocket')?.id, 'card');
  assert.equal(scrollLandingSurface(origin, bounds, [above], 'rocket'), undefined);
  assert.equal(scrollLandingSurface(origin, bounds, [distant], 'parachute'), undefined);
});
const card = (id: string, top: number, bottom: number): Surface => ({
  id,
  rect: { left: 20, right: 370, top, bottom },
});
function journey(engine: CompanionEngine, point: { x: number; y: number }, surfaces: Surface[]) {
  const first = engine.plan(point, bounds, surfaces);
  assert.ok(first);
  const legs = [first.leg];
  let next = engine.advance(first.token);
  while (next) {
    legs.push(next.leg);
    next = engine.advance(first.token);
  }
  return legs;
}

test('a tall price card is reached at its lower edge, climbed, and walked along', () => {
  const surface = card('price', 460, 706);
  const legs = journey(new CompanionEngine(), { x: 80, y: 748 }, [surface]);
  assert.deepEqual(
    legs.map((leg) => leg.mode),
    ['walk', 'jump', 'climb', 'walk'],
  );
  const climb = legs.find((leg) => leg.mode === 'climb')!;
  assert.equal(climb.from.y, surface.rect.bottom);
  assert.equal(climb.to.y, surface.rect.top);
  assert.ok(isOnTop(legs.at(-1)!.to, surface.rect));
  assert.ok(legs.every((leg) => leg.duration > 0 && Number.isFinite(leg.duration)));
});

test('nearby card tops use a jump with a visible arc and exact landing', () => {
  const surface = card('near', 672, 720);
  const legs = journey(new CompanionEngine(), { x: 195, y: 748 }, [surface]);
  assert.equal(legs[0].mode, 'jump');
  assert.ok(legs[0].arc > 20);
  assert.deepEqual(sampleLeg(legs[0], 1), legs[0].to);
  assert.ok(sampleLeg(legs[0], 0.5).y < (legs[0].from.y + legs[0].to.y) / 2);
});

test('every walk is horizontal after fractional arrivals, narrow pills, and interruptions', () => {
  const surfaces = [
    card('card', 440, 700),
    { id: 'pill', rect: { left: 40, right: 140, top: 550, bottom: 576 } },
    { id: 'price', rect: { left: 240, right: 350, top: 460, bottom: 520 } },
  ];
  for (const point of [
    { x: 80, y: 552.5 },
    { x: 90, y: 440.1 },
    { x: 150, y: 747.5 },
  ]) {
    for (const leg of journey(new CompanionEngine(), point, surfaces)) {
      if (leg.mode === 'walk') assert.equal(leg.from.y, leg.to.y);
    }
  }
});

test('add-bar controls and price pills are reachable semantic platforms inside a card', () => {
  const engine = new CompanionEngine();
  const surfaces = [
    card('card', 440, 730),
    { id: 'add', label: 'Add this bar', rect: { left: 38, right: 350, top: 670, bottom: 714 } },
    { id: 'price', label: '37 SEK', rect: { left: 38, right: 140, top: 590, bottom: 615 } },
  ];
  const first = engine.plan({ x: 180, y: 748 }, bounds, surfaces)!;
  assert.equal(first.surface?.id, 'add');
  let point = first.leg.to;
  const visited = new Set<string>();
  for (let i = 0; i < 5; i++) {
    const legs = journey(engine, point, surfaces);
    const last = legs.at(-1)!;
    if (last.surfaceId) visited.add(last.surfaceId);
    point = last.to;
  }
  assert.ok(visited.has('price'));
});

test('exploration visits nested controls instead of bouncing forever between a card and its price', () => {
  const engine = new CompanionEngine(),
    visited = new Set<string>();
  const surfaces = [
    card('card', 440, 730),
    { id: 'price', label: '37 SEK', rect: { left: 240, right: 350, top: 460, bottom: 510 } },
    { id: 'pill', label: '0.5 L', rect: { left: 38, right: 140, top: 560, bottom: 585 } },
    { id: 'add', label: 'Add this bar', rect: { left: 38, right: 350, top: 670, bottom: 714 } },
  ];
  let point = { x: 180, y: 748 };
  for (let i = 0; i < 30; i++) {
    const plan = engine.plan(point, bounds, surfaces)!;
    if (plan.surface) visited.add(plan.surface.id);
    let leg = plan.leg,
      next = engine.advance(plan.token);
    while (next) {
      leg = next.leg;
      next = engine.advance(plan.token);
    }
    point = leg.to;
  }
  assert.deepEqual([...visited].sort(), ['add', 'card', 'pill', 'price']);
});

test('the geometry adapter rests or strolls on the requested ledge without choosing another target', () => {
  const engine = new CompanionEngine();
  const surfaces = [card('home', 600, 700), card('other', 510, 590)];
  const rest = engine.plan({ x: 150, y: 600 }, bounds, surfaces, { intent: 'rest' })!;
  assert.equal(rest.leg.mode, 'idle');
  const stroll = engine.plan({ x: 150, y: 600 }, bounds, surfaces, { intent: 'stroll' })!;
  assert.equal(stroll.leg.mode, 'walk');
  assert.equal(stroll.leg.from.y, stroll.leg.to.y);
  assert.equal(stroll.surface?.id, 'home');
  assert.ok(Math.abs(stroll.leg.to.x - stroll.leg.from.x) <= 65);
});

test('walking and climbing stay within the mobile viewport, including narrow screens', () => {
  for (const width of [320, 390, 768]) {
    const world = { ...bounds, right: width - 28 };
    const engine = new CompanionEngine();
    const first = engine.plan({ x: width / 2, y: 748 }, world, [card('card', 460, 730)]);
    assert.ok(first);
    let current: typeof first | undefined = first;
    while (current) {
      for (let p = 0; p <= 1; p += 0.05) {
        const pose = sampleLeg(current.leg, p);
        assert.ok(pose.x >= world.left && pose.x <= world.right);
        assert.ok(pose.y >= world.top - 0.001 && pose.y <= world.bottom);
      }
      current = engine.advance(first.token);
    }
  }
});

test('releasing in midair falls onto the first platform below the feet', () => {
  const legs = journey(new CompanionEngine(), { x: 150, y: 280 }, [
    card('lower', 550, 700),
    card('upper', 350, 490),
  ]);
  assert.equal(legs.length, 1);
  assert.equal(legs[0].mode, 'fall');
  assert.equal(legs[0].to.y, 350);
});

test('falling still lands on a recently visited platform', () => {
  const engine = new CompanionEngine();
  const surfaces = [card('upper', 350, 490), card('lower', 550, 700)];
  engine.plan({ x: 150, y: 280 }, bounds, surfaces);
  const [leg] = journey(engine, { x: 150, y: 300 }, surfaces);
  assert.equal(leg.to.y, 350);
  assert.equal(leg.surfaceId, 'upper');
});

test('an absent landing surface recovers to the floor', () => {
  const [leg] = journey(new CompanionEngine(), { x: 150, y: 280 }, []);
  assert.equal(leg.mode, 'fall');
  assert.equal(leg.to.y, bounds.bottom);
});

test('a high isolated component is not reached by climbing empty air', () => {
  const legs = journey(new CompanionEngine(), { x: 150, y: 748 }, [card('header', 140, 200)]);
  assert.ok(legs.every((leg) => leg.mode === 'walk'));
  assert.ok(legs.every((leg) => leg.to.y === bounds.bottom));
});

test('unreachable unvisited headers do not strand exploration on the floor', () => {
  const engine = new CompanionEngine();
  const surfaces = [card('header', 140, 200), card('reachable', 600, 800)];
  let climbs = 0;
  for (let i = 0; i < 12; i++) {
    const legs = journey(engine, { x: 150, y: bounds.bottom }, surfaces);
    if (legs.some((leg) => leg.surfaceId === 'reachable' && leg.mode === 'climb')) climbs++;
  }
  assert.ok(climbs >= 8, 'return to reachable ledges after occasional floor exploration');
});

test('cancel, pause, rapid replan, and disposal invalidate every old completion', () => {
  const engine = new CompanionEngine();
  const first = engine.plan({ x: 100, y: 748 }, bounds, [card('one', 460, 720)])!;
  const second = engine.plan({ x: 200, y: 748 }, bounds, [card('two', 500, 730)])!;
  assert.equal(engine.advance(first.token), undefined);
  engine.setPaused(true);
  assert.equal(engine.advance(second.token), undefined);
  assert.equal(engine.plan({ x: 100, y: 748 }, bounds, []), undefined);
  engine.setPaused(false);
  const third = engine.plan({ x: 100, y: 748 }, bounds, [])!;
  engine.dispose();
  assert.equal(engine.advance(third.token), undefined);
  assert.equal(engine.plan({ x: 100, y: 748 }, bounds, []), undefined);
});

test('invalid, offscreen, and collapsed surfaces never create invalid positions', () => {
  const surfaces = [
    card('above', -200, 0),
    card('below', 950, 1100),
    card('zero', 440, 440),
    card('bad', NaN, 600),
  ];
  const legs = journey(new CompanionEngine(), { x: NaN, y: Infinity }, surfaces);
  assert.ok(
    legs.every((leg) => [leg.from.x, leg.from.y, leg.to.x, leg.to.y].every(Number.isFinite)),
  );
});

test('world measurements are scoped, deduplicated, bounded, and tolerate failures', async () => {
  const registry = new SurfaceRegistry();
  registry.register({ scope: () => 'prices', measure: () => card('generic', 500, 700) });
  registry.register({
    scope: () => 'prices',
    measure: () => ({ ...card('semantic', 500, 700), label: 'A bar' }),
  });
  registry.register({ scope: () => 'tonight', measure: () => card('other-tab', 300, 500) });
  registry.register({
    scope: () => 'prices',
    measure: () => {
      throw new Error('unmounted');
    },
  });
  registry.register({ scope: () => 'prices', measure: () => new Promise(() => {}) });
  const result = await registry.read('prices', 5);
  assert.deepEqual(
    result.map((surface) => surface.id),
    ['semantic'],
  );
});

test('deep-list controls are measured even after more than 64 mounted sources', async () => {
  const registry = new SurfaceRegistry();
  for (let i = 0; i < 90; i++) {
    registry.register({ scope: () => 'prices', measure: () => undefined });
  }
  const action = () => {};
  registry.register({
    scope: () => 'prices',
    measure: () => ({
      ...card('last-add-button', 670, 714),
      label: 'Add last bar',
      action,
    }),
  });
  const surfaces = await registry.read('prices');
  assert.equal(surfaces.length, 1);
  assert.equal(surfaces[0].id, 'last-add-button');
  assert.equal(surfaces[0].action, action);
});

test('late native measurements cannot resurrect an unmounted component or a different scene', async () => {
  const registry = new SurfaceRegistry();
  let resolve!: (surface: Surface) => void;
  let scope = 'prices';
  const source: SurfaceSource = {
    scope: () => scope,
    measure: () =>
      new Promise((done) => {
        resolve = done;
      }),
  };
  const unregister = registry.register(source);
  const pending = registry.read('prices');
  await Promise.resolve();
  unregister();
  scope = 'tonight';
  resolve(card('old', 400, 600));
  assert.deepEqual(await pending, []);
});

test('registry invalidation signals layout/unmount changes and unsubscribes cleanly', () => {
  const registry = new SurfaceRegistry();
  let changed = 0;
  const unsubscribe = registry.subscribe(() => changed++);
  const remove = registry.register({ scope: () => 'prices', measure: () => card('one', 400, 600) });
  remove();
  assert.equal(changed, 2);
  unsubscribe();
  registry.invalidate();
  assert.equal(changed, 2);
});

test('surface actions are metadata and are never executed by autonomous movement', () => {
  let clicked = 0;
  journey(new CompanionEngine(), { x: 150, y: 748 }, [
    { ...card('button', 670, 720), action: () => clicked++ },
  ]);
  assert.equal(clicked, 0);
});

test('throwing preserves release velocity, then bounces off the viewport with energy loss', () => {
  const body = launchThrow({ x: bounds.right - 2, y: 300 }, { x: 1200, y: -300 }, bounds);
  const next = stepThrow(body, bounds, [], 16);
  assert.ok(next.vx < 0 && Math.abs(next.vx) < 1200);
  assert.ok(next.x >= bounds.left && next.x <= bounds.right);
  assert.ok(next.y < 300);
});

test('fast throws cannot tunnel through card tops, and the first bounce rises again', () => {
  const platform = card('ledge', 400, 600).rect;
  const body = launchThrow({ x: 180, y: 395 }, { x: 400, y: 1800 }, bounds);
  const next = stepThrow(body, bounds, [platform], 32);
  assert.ok(next.y <= platform.top);
  assert.ok(next.vy < 0);
  assert.ok(next.vx > 0 && next.vx < body.vx);
});

test('a thrown companion settles and is ready for roaming at several frame rates', () => {
  for (const dt of [8, 16, 33]) {
    let body = launchThrow({ x: 120, y: 240 }, { x: 1700, y: -900 }, bounds);
    let frames = 0;
    while (!body.settled && frames++ < 15000 / dt) {
      body = stepThrow(body, bounds, [card('ledge', 450, 650).rect], dt);
      assert.ok(body.x >= bounds.left && body.x <= bounds.right);
      assert.ok(body.y >= bounds.top && body.y <= bounds.bottom);
    }
    assert.ok(body.settled, `failed to settle at ${dt}ms`);
    assert.ok(body.y === 450 || body.y === bounds.bottom);
    assert.equal(body.vx, 0);
    assert.equal(body.vy, 0);
  }
});

test('a delayed frame and invalid release velocity cannot launch the companion outside bounds', () => {
  let body = launchThrow({ x: NaN, y: Infinity }, { x: Infinity, y: NaN }, bounds);
  body = stepThrow(body, bounds, [], 60000);
  assert.ok([body.x, body.y, body.vx, body.vy].every(Number.isFinite));
  assert.ok(body.y <= bounds.bottom && body.x <= bounds.right);
});

test('only sustained fast scrolling deploys the parachute or rocket', () => {
  assert.equal(scrollRescueMode(1500, 180), 'parachute');
  assert.equal(scrollRescueMode(-1500, 180), 'rocket');
  assert.equal(scrollRescueMode(200, 300), undefined);
  assert.equal(scrollRescueMode(-200, 300), undefined);
  assert.equal(scrollRescueMode(12000, 40), undefined);
  assert.equal(scrollRescueMode(-12000, 40), undefined);
});

test('short batched Android scrolls request a descent instead of flight in both directions', () => {
  for (const direction of [1, -1]) {
    let gesture = stepScrollGesture(idleScrollGesture, direction * 48, 16, true);
    assert.equal(scrollGestureAction(gesture), undefined);
    for (let i = 0; i < 8; i++) {
      gesture = stepScrollGesture(gesture, 0, 16, true);
      assert.notEqual(scrollGestureAction(gesture), 'parachute');
      assert.notEqual(scrollGestureAction(gesture), 'rocket');
    }
    assert.equal(scrollGestureAction(gesture), 'descend');
  }
});

test('gentle continuous scrolling descends, while a longer fast swipe still flies', () => {
  for (const direction of [1, -1]) {
    let slow = { ...idleScrollGesture },
      fast = { ...idleScrollGesture };
    for (let i = 0; i < 14; i++) {
      slow = stepScrollGesture(slow, direction * 5, 16, true);
      fast = stepScrollGesture(fast, direction * 32, 16, true);
    }
    assert.equal(scrollGestureAction(slow), 'descend');
    assert.equal(scrollGestureAction(fast), direction === 1 ? 'parachute' : 'rocket');
    const next = stepScrollGesture(fast, 0, 16, false);
    assert.equal(scrollGestureAction(next), undefined);
  }
});

test('tiny gestures do not accumulate into a flight across pauses or direction reversals', () => {
  let gesture = { ...idleScrollGesture };
  for (let i = 0; i < 10; i++) {
    gesture = stepScrollGesture(gesture, 35, 16, true);
    for (let j = 0; j < 15; j++) gesture = stepScrollGesture(gesture, 0, 16, true);
    assert.equal(gesture.distance, 35);
  }
  const reversed = stepScrollGesture(gesture, -25, 16, true);
  assert.equal(reversed.distance, 25);
  assert.equal(scrollGestureAction(reversed), undefined);
});

test('small-scroll descent walks to the card edge and climbs down onto a real lower control', () => {
  const engine = new CompanionEngine();
  const surfaces: Surface[] = [
    { id: 'card', rect: { left: 40, right: 350, top: 220, bottom: 450 } },
    { id: 'button', rect: { left: 56, right: 334, top: 360, bottom: 404 } },
  ];
  const plan = engine.plan({ x: 100, y: 220 }, bounds, surfaces, { intent: 'descend' })!;
  const legs = [plan.leg];
  let next = engine.advance(plan.token);
  while (next) {
    legs.push(next.leg);
    next = engine.advance(plan.token);
  }
  assert.equal(plan.surface?.id, 'button');
  assert.deepEqual(
    legs.map((leg) => leg.mode),
    ['walk', 'climb'],
  );
  const climb = legs[1];
  assert.equal(climb.from.x, climb.to.x);
  assert.ok(climb.to.y > climb.from.y);
  assert.equal(climb.to.y, surfaces[1].rect.top);
  assert.equal(climb.arc, 0);
});

test('small scrolling on the viewport floor stays grounded without inventing a climb', () => {
  const engine = new CompanionEngine();
  const plan = engine.plan({ x: 160, y: bounds.bottom }, bounds, [], { intent: 'descend' })!;
  assert.equal(plan.leg.mode, 'idle');
  assert.equal(plan.leg.from.y, bounds.bottom);
  assert.equal(plan.leg.to.y, bounds.bottom);
});

test('descent uses the enclosing card wall across gaps between its nested controls', () => {
  const engine = new CompanionEngine();
  const surfaces: Surface[] = [
    { id: 'card', rect: { left: 40, right: 350, top: 180, bottom: 450 } },
    { id: 'title', rect: { left: 56, right: 334, top: 220, bottom: 280 } },
    { id: 'button', rect: { left: 56, right: 334, top: 360, bottom: 404 } },
  ];
  const plan = engine.plan({ x: 100, y: 220 }, bounds, surfaces, { intent: 'descend' })!;
  const climb = engine.advance(plan.token)?.leg;
  assert.equal(climb?.mode, 'climb');
  assert.equal(climb?.surfaceId, 'card');
  assert.equal(climb?.to.y, 360);
  assert.equal(engine.advance(plan.token), undefined);
});

class PointerTarget {
  style = { touchAction: '' };
  listeners = new Map<string, EventListener>();
  capture: number | undefined;
  addEventListener(type: string, listener: EventListener) {
    this.listeners.set(type, listener);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
  setPointerCapture(id: number) {
    this.capture = id;
  }
  hasPointerCapture(id: number) {
    return this.capture === id;
  }
  releasePointerCapture() {
    this.capture = undefined;
  }
  dispatch(type: string, x = 0, y = 0, pointerId = 1) {
    let prevented = false;
    this.listeners.get(type)?.({
      type,
      clientX: x,
      clientY: y,
      pointerId,
      button: 0,
      preventDefault: () => {
        prevented = true;
      },
      stopImmediatePropagation: () => {},
    } as unknown as Event);
    return prevented;
  }
}

test('web adapter handles a single-move throw and suppresses its synthetic click', () => {
  const target = new PointerTarget();
  let activated = 0,
    released: { point: { x: number; y: number }; velocity: { x: number; y: number } } | undefined;
  const detach = attachPointerDrag(target as unknown as HTMLElement, {
    begin: () => {},
    activate: () => activated++,
    move: () => {},
    release: (point, velocity) => {
      released = { point, velocity };
    },
  });
  target.dispatch('pointerdown', 100, 200);
  target.dispatch('pointermove', 260, 150);
  target.dispatch('pointerup', 270, 140);
  assert.equal(activated, 1);
  assert.deepEqual(released?.point, { x: 270, y: 140 });
  assert.ok(released!.velocity.x > 0 && released!.velocity.y < 0);
  assert.equal(target.dispatch('click'), true);
  assert.equal(target.dispatch('click'), false);
  detach();
  assert.equal(target.listeners.size, 0);
});

test('losing pointer capture drops from the last actual position, then allows another drag', () => {
  const target = new PointerTarget(),
    drops: { x: number; y: number }[] = [];
  const detach = attachPointerDrag(target as unknown as HTMLElement, {
    begin: () => {},
    activate: () => {},
    move: () => {},
    release: (point) => {
      drops.push(point);
    },
  });
  target.dispatch('pointerdown', 100, 200);
  target.dispatch('pointermove', 250, 300);
  target.dispatch('lostpointercapture');
  target.dispatch('pointerdown', 250, 300, 2);
  target.dispatch('pointermove', 180, 240, 2);
  target.dispatch('pointercancel', 0, 0, 2);
  assert.deepEqual(drops, [
    { x: 250, y: 300 },
    { x: 180, y: 240 },
  ]);
  detach();
});

test('map gliding has no gravity and comes to rest without seeking a floor', () => {
  const world = { left: 0, right: 1000, top: 0, bottom: 1000 };
  let body = launchThrow({ x: 200, y: 300 }, { x: 600, y: 0 }, world);
  for (let i = 0; i < 160; i++) body = stepGlide(body, world, 16);
  assert.equal(body.y, 300);
  assert.ok(body.x > 400 && body.x < 430);
  assert.equal(body.settled, true);
  const dropped = stepGlide(launchThrow({ x: 3, y: 12 }, { x: 0, y: 0 }, world), world, 64);
  assert.deepEqual(dropped, { x: 3, y: 12, vx: 0, vy: 0, settled: true });
});

test('map momentum is independent of frame timing and bounces from every real edge', () => {
  const world = { left: 0, right: 1000, top: 0, bottom: 1000 };
  const simulate = (dt: number) => {
    let body = launchThrow({ x: 500, y: 500 }, { x: 300, y: -200 }, world);
    for (let elapsed = 0; elapsed < 1024; elapsed += dt) body = stepGlide(body, world, dt);
    return body;
  };
  const fast = simulate(8),
    slow = simulate(32);
  assert.ok(Math.hypot(fast.x - slow.x, fast.y - slow.y) < 0.001);
  for (const velocity of [
    { x: -1800, y: 0 },
    { x: 1800, y: 0 },
    { x: 0, y: -1800 },
    { x: 0, y: 1800 },
  ]) {
    const initial = { x: velocity.x < 0 ? 1 : 999, y: velocity.y < 0 ? 1 : 999 };
    const bounced = stepGlide(launchThrow(initial, velocity, world), world, 32);
    assert.ok(bounced.x >= 0 && bounced.x <= 1000 && bounced.y >= 0 && bounced.y <= 1000);
    if (velocity.x) assert.ok(velocity.x * bounced.vx < 0);
    if (velocity.y) assert.ok(velocity.y * bounced.vy < 0);
  }
});
