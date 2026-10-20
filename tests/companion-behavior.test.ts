import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulatedClock } from 'xstate';
import { CompanionBehavior, calmBehavior, livelyBehavior } from '@gaute/companion-engine';

function fixture() {
  const clock = new SimulatedClock();
  const behavior = new CompanionBehavior({ owner: 'list', clock });
  return {
    behavior,
    clock,
    state: behavior.getSnapshot,
    advance: (ms: number) => clock.increment(ms),
  };
}

test('custom interaction deadlines do not leak into later tab navigation', () => {
  const f = fixture();
  f.behavior.navigate('filters', 1, 1500);
  f.advance(800);
  assert.equal(f.state().phase, 'navigating');
  f.advance(700);
  assert.equal(f.state().phase, 'settling');
  f.behavior.navigate('map', 2);
  f.advance(calmBehavior.navigationMs);
  assert.equal(f.state().phase, 'settling');
  f.behavior.dispose();
});

test('calm routines rest between short strolls and explore only after two completed strolls', () => {
  const f = fixture();
  f.advance(calmBehavior.idleMs - 1);
  assert.equal(f.state().phase, 'resting');
  f.advance(1);
  assert.equal(f.state().intent, 'stroll');
  const token = f.behavior.beginMotion('list', 'walk', 'pill')!;
  f.advance(30000);
  assert.equal(f.state().phase, 'moving', 'elapsed time cannot replace an unfinished movement');
  f.behavior.complete('list', token, 'pill');
  assert.equal(f.state().phase, 'inspecting');
  f.advance(calmBehavior.inspectMs);
  assert.equal(f.state().phase, 'resting');
  f.advance(calmBehavior.idleMs);
  assert.equal(f.state().intent, 'stroll');
  const second = f.behavior.beginMotion('list', 'walk', 'pill')!;
  f.behavior.complete('list', second, 'pill');
  assert.equal(f.state().phase, 'resting', 'do not repeat the same speech bubble');
  f.advance(calmBehavior.idleMs);
  assert.equal(f.state().intent, 'explore');
  f.behavior.dispose();
});

test('layout changes preserve quiet time and do not consume routine steps', () => {
  const f = fixture();
  f.advance(2000);
  for (let i = 0; i < 20; i++) {
    f.behavior.cancel('list', 0);
    f.behavior.enter('list');
  }
  assert.equal(f.state().phase, 'resting');
  f.advance(calmBehavior.idleMs - 2000);
  const first = f.behavior.beginMotion('list', 'walk')!;
  f.behavior.cancel('list', first);
  const second = f.state().token;
  assert.notEqual(second, first);
  f.behavior.complete('list', first, 'stale-pill');
  assert.equal(f.state().phase, 'ready');
  assert.equal(f.state().intent, 'stroll');
  f.behavior.dispose();
});

test('drag, throw, regrab and landing reject stale completions and lower priority reactions', () => {
  const f = fixture();
  f.behavior.focus('list', 'bar');
  const walk = f.behavior.beginMotion('list', 'run', 'bar')!;
  const drag = f.behavior.drag('list')!;
  assert.equal(f.behavior.react('list', 'flip'), false);
  assert.equal(f.behavior.scroll('list', 'parachute'), undefined);
  f.behavior.complete('list', walk, 'bar');
  assert.equal(f.state().phase, 'dragging');
  f.behavior.release('list', drag);
  assert.equal(f.state().phase, 'throwing');
  const regrab = f.behavior.drag('list')!;
  f.behavior.settled('list', drag);
  assert.equal(f.state().phase, 'dragging');
  f.behavior.release('list', regrab);
  f.behavior.settled('list', regrab);
  assert.equal(f.state().phase, 'settling');
  f.advance(calmBehavior.recoveryMs);
  assert.equal(f.state().phase, 'resting');
  f.behavior.dispose();
});

test('scroll direction changes retain ownership and land into a quiet recovery', () => {
  const f = fixture();
  const token = f.behavior.scroll('list', 'parachute')!;
  assert.equal(f.state().phase, 'scrolling');
  assert.equal(f.behavior.react('list', 'wave'), false);
  assert.equal(f.behavior.scroll('list', 'rocket'), token);
  f.behavior.land('list', token);
  assert.equal(f.state().phase, 'landing');
  f.behavior.settled('list', token);
  assert.equal(f.state().phase, 'settling');
  f.advance(calmBehavior.recoveryMs - 1);
  assert.equal(f.state().phase, 'settling');
  f.advance(1);
  assert.equal(f.state().phase, 'resting');
  f.behavior.dispose();
});

test('one renderer owns behavior and tab switches invalidate hidden renderers immediately', () => {
  const f = fixture();
  const drag = f.behavior.drag('list')!;
  f.behavior.navigate('map', 1);
  assert.equal(f.state().phase, 'navigating');
  assert.equal(f.behavior.beginMotion('list', 'walk'), undefined);
  f.behavior.release('list', drag);
  assert.equal(f.state().owner, 'map');
  f.behavior.navigate('tonight', 2);
  f.behavior.finishNavigation(1);
  assert.equal(f.state().phase, 'navigating');
  f.advance(calmBehavior.navigationMs);
  assert.equal(f.state().phase, 'settling');
  assert.equal(f.state().owner, 'tonight');
  f.behavior.dispose();
});

test('a bar selected during a tab transition takes priority over queued feedback at arrival', () => {
  const f = fixture();
  f.behavior.navigate('map', 5);
  assert.equal(f.behavior.react('map', 'flip'), true);
  assert.equal(f.behavior.focus('map', 'selected'), true);
  f.advance(calmBehavior.navigationMs);
  assert.equal(f.state().phase, 'ready');
  assert.equal(f.state().intent, 'focus');
  assert.equal(f.state().target, 'selected');
  assert.ok(
    f.behavior.getTrace().some((entry) => entry.from === 'navigating' && entry.to === 'ready'),
  );
  f.behavior.dispose();
});

test('reaction timers are canceled when interrupted and cannot restart old behavior', () => {
  const f = fixture();
  f.behavior.react('list', 'flip');
  f.advance(500);
  f.behavior.drag('list');
  f.advance(10000);
  assert.equal(f.state().phase, 'dragging');
  f.behavior.dispose();
});

test('background, pause and reduced motion gates resume only after every blocking flag clears', () => {
  const f = fixture();
  const token = f.behavior.scroll('list', 'parachute')!;
  f.behavior.configure({ paused: true });
  f.behavior.configure({ active: false, reduced: true });
  f.behavior.configure({ paused: false });
  assert.equal(f.state().phase, 'inactive');
  f.behavior.configure({ active: true });
  assert.equal(f.state().phase, 'reduced');
  f.behavior.settled('list', token);
  assert.equal(f.state().phase, 'reduced');
  f.behavior.configure({ reduced: false });
  assert.equal(f.state().phase, 'resting');
  f.behavior.dispose();
});

test('explicit focus bypasses idle timing and route changes cancel pending reactions', () => {
  const f = fixture();
  assert.equal(f.behavior.focus('list', 'selected-bar'), true);
  assert.equal(f.state().phase, 'ready');
  assert.equal(f.state().intent, 'focus');
  assert.equal(f.state().target, 'selected-bar');
  f.behavior.react('list', 'balance');
  f.behavior.enter('/account');
  f.advance(calmBehavior.reactionMs);
  assert.equal(f.state().owner, '/account');
  assert.equal(f.state().phase, 'resting');
  f.behavior.dispose();
});

test('policy is configurable and invalid durations are rejected', () => {
  const clock = new SimulatedClock();
  const behavior = new CompanionBehavior({ clock, policy: { idleMs: 9000, exploreEvery: 1 } });
  clock.increment(8999);
  assert.equal(behavior.getSnapshot().phase, 'resting');
  clock.increment(1);
  assert.equal(behavior.getSnapshot().intent, 'explore');
  behavior.dispose();
  assert.throws(() => new CompanionBehavior({ policy: { idleMs: NaN } }));
});

test('disposal cancels scheduled behavior and effect remounts retain the live controller', async () => {
  const f = fixture();
  const release = f.behavior.retain();
  release();
  const releaseAgain = f.behavior.retain();
  await Promise.resolve();
  f.advance(calmBehavior.idleMs);
  assert.equal(f.state().phase, 'ready');
  releaseAgain();
  await Promise.resolve();
  let notifications = 0;
  f.behavior.subscribe(() => notifications++);
  f.advance(30000);
  f.behavior.navigate('map', 123);
  assert.equal(notifications, 0);
});

test('restored offsets and input on another page cannot activate scroll recovery', async () => {
  const { armUserScroll, isUserScroll } = await import('@gaute/companion-engine');
  assert.equal(isUserScroll(undefined, 'list', 1000), false);
  const gesture = armUserScroll('list', 1000);
  assert.equal(isUserScroll(gesture, 'list', 1100), true);
  assert.equal(isUserScroll(gesture, 'tonight', 1100), false);
  assert.equal(isUserScroll(gesture, 'list', 1400), false);
});

test('externally completed map navigation retains ownership until a real landing', () => {
  const f = fixture();
  f.behavior.navigate('map', 1, null);
  f.behavior.focus('map', 'selected-bar');
  f.advance(5000);
  assert.equal(f.state().phase, 'navigating');
  assert.equal(f.behavior.beginMotion('map', 'walk'), undefined);
  f.behavior.finishNavigation(0);
  assert.equal(f.state().phase, 'navigating');
  f.behavior.finishNavigation(1);
  assert.equal(f.state().phase, 'ready');
  assert.equal(f.state().target, 'selected-bar');
  f.behavior.navigate('list', 2);
  f.advance(calmBehavior.navigationMs);
  assert.equal(f.state().phase, 'settling');
});

test('lively pacing acts sooner while preserving explicit pause and reduced motion', () => {
  const clock = new SimulatedClock();
  const behavior = new CompanionBehavior({ owner: 'map', clock, policy: livelyBehavior });
  clock.increment(1399);
  assert.equal(behavior.getSnapshot().phase, 'resting');
  clock.increment(1);
  assert.equal(behavior.getSnapshot().phase, 'ready');
  behavior.configure({ paused: true });
  clock.increment(10000);
  assert.equal(behavior.getSnapshot().phase, 'paused');
  behavior.configure({ paused: false, reduced: true });
  clock.increment(10000);
  assert.equal(behavior.getSnapshot().phase, 'reduced');
  behavior.dispose();
});
