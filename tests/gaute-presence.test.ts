import test from 'node:test';
import { SimulatedClock } from 'xstate';
import { CompanionBehavior } from '@gaute/companion-engine';
import assert from 'node:assert/strict';
import {
  GAUTE_ACCOUNT_DURATION,
  GAUTE_SHEET_DURATION,
  gauteSheetTop,
  gauteInteractionPose,
} from '../src/lib/gaute-interactions';
import {
  GautePresence,
  gauteFlightPose,
  gauteTabPoint,
  type GauteMapPose,
  type GautePageCapture,
} from '../src/lib/gaute-presence';

const pose: GauteMapPose = {
  point: { x: 120, y: 250 },
  frame: {
    coordinate: { latitude: 58, longitude: 12 },
    mode: 'idle',
    frame: 0,
    facing: 1,
    paused: false,
    spriteSize: 40,
    lift: 0,
  },
};
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('the route sheet keeps its capture and navigation lease through the route commit', () => {
  const clock = new SimulatedClock();
  const gaute = new GautePresence(new CompanionBehavior({ owner: 'map', clock }));
  gaute.attachMap(() => pose);
  gaute.interactWith('route');
  const sheet = gaute.getSnapshot().interaction!;
  assert.deepEqual(sheet.origin, pose.point);
  assert.equal(gaute.getSnapshot().overlay, 'route');
  assert.equal(gaute.mapVisible(), true);
  assert.equal(gaute.companionLayer(), 'app');
  gaute.setRoute('/route');
  assert.equal(gaute.getSnapshot().interaction, sheet);
  assert.equal(gaute.behavior.getSnapshot().owner, '/route');
  clock.increment(GAUTE_SHEET_DURATION * 2);
  assert.equal(
    gaute.getSnapshot().interaction,
    sheet,
    'loading the sheet must not consume its animation',
  );
  gaute.mountSheet('route', sheet.id);
  assert.equal(gaute.mapVisible(), false);
  assert.equal(gaute.companionLayer(), 'route');
  clock.increment(GAUTE_SHEET_DURATION);
  assert.equal(
    gaute.getSnapshot().interaction,
    sheet,
    'only the displayed animation completes the handoff',
  );
  gaute.finishInteraction(sheet.id);
  assert.equal(gaute.getSnapshot().interaction, undefined);
  assert.equal(gaute.getSnapshot().overlay, 'route');
  gaute.setRoute('/explore');
  assert.equal(gaute.getSnapshot().overlay, undefined);
  assert.equal(gaute.mapVisible(), true);
});

test('leaving a route sheet mid-rise rejects its completion and a fresh reopen gets a new lease', () => {
  const clock = new SimulatedClock();
  const gaute = new GautePresence(new CompanionBehavior({ owner: 'map', clock }));
  gaute.interactWith('route');
  gaute.setRoute('/route');
  const first = gaute.getSnapshot().interaction!.id;
  clock.increment(100);
  gaute.setRoute('/explore');
  gaute.interactWith('route');
  gaute.setRoute('/route');
  const second = gaute.getSnapshot().interaction!.id;
  gaute.finishInteraction(first);
  clock.increment(GAUTE_SHEET_DURATION - 100);
  assert.equal(gaute.getSnapshot().interaction?.id, second);
  gaute.setRoute('/venue/example');
  assert.equal(gaute.getSnapshot().overlay, undefined);
  assert.equal(gaute.getSnapshot().interaction, undefined);
  gaute.setRoute('/route');
  assert.equal(gaute.getSnapshot().overlay, 'route');
  assert.equal(
    gaute.getSnapshot().interaction,
    undefined,
    'revealing an existing sheet does not replay its rise',
  );
});

test('filter and route sheets use identical collision, squash, and launch poses', () => {
  for (let i = 0; i <= 100; i++) {
    const args = [
      i / 100,
      { x: 150, y: 600 },
      { x: 350, y: 31 },
      { x: 245, y: 125 },
      8,
      844,
    ] as const;
    assert.deepEqual(
      gauteInteractionPose('filters', ...args),
      gauteInteractionPose('route', ...args),
    );
  }
});

test('account navigation retains its dive across the route commit and cancels on leaving', () => {
  const clock = new SimulatedClock();
  const gaute = new GautePresence(new CompanionBehavior({ owner: 'map', clock }));
  gaute.attachMap(() => pose);
  gaute.accountIcon = { x: 346, y: 31 };
  gaute.interactWith('account');
  const dive = gaute.getSnapshot().interaction!;
  assert.deepEqual(dive.origin, pose.point);
  assert.deepEqual(dive.anchor, gaute.accountIcon);
  assert.equal(gaute.mapVisible(), false);
  gaute.setRoute('/account');
  assert.equal(gaute.getSnapshot().interaction, dive);
  clock.increment(GAUTE_ACCOUNT_DURATION - 1);
  assert.equal(gaute.getSnapshot().interaction, dive);
  gaute.setRoute('/explore');
  assert.equal(gaute.getSnapshot().interaction, undefined);
  clock.increment(1);
  assert.equal(gaute.mapVisible(), true);
  assert.equal(gaute.behavior.getSnapshot().owner, 'map');
});

test('filter opening never waits for map measurement and retains a single modal owner after landing', () => {
  const clock = new SimulatedClock();
  const gaute = new GautePresence(new CompanionBehavior({ owner: 'map', clock }));
  gaute.attachMap(() => new Promise(() => {}));
  gaute.interactWith('filters');
  gaute.setRoute('/filters');
  assert.equal(gaute.getSnapshot().overlay, 'filters');
  assert.equal(gaute.mapActive(), false);
  assert.equal(gaute.mapVisible(), true);
  gaute.mountSheet('filters', gaute.getSnapshot().interaction!.id);
  assert.equal(gaute.mapVisible(), false);
  assert.equal(gaute.behavior.getSnapshot().owner, '/filters');
  clock.increment(GAUTE_SHEET_DURATION - 1);
  assert.equal(gaute.getSnapshot().interaction?.kind, 'filters');
  clock.increment(1);
  assert.equal(gaute.getSnapshot().interaction?.kind, 'filters');
  gaute.finishInteraction(gaute.getSnapshot().interaction!.id);
  assert.equal(gaute.getSnapshot().interaction, undefined);
  assert.equal(gaute.getSnapshot().overlay, 'filters');
  gaute.setRoute('/explore');
  assert.equal(gaute.getSnapshot().overlay, undefined);
  assert.equal(gaute.mapVisible(), true);
  assert.equal(gaute.behavior.getSnapshot().owner, 'map');
});

test('closing and immediately reopening filters rejects the old launch completion', () => {
  const clock = new SimulatedClock();
  const gaute = new GautePresence(new CompanionBehavior({ owner: 'list', clock }));
  gaute.setRoute('/prices');
  const detach = gaute.attachPage(() => ({ x: 150, y: 400 }));
  gaute.attachPage(() => ({ x: 180, y: 450 }));
  detach();
  gaute.interactWith('filters');
  gaute.setRoute('/filters');
  const first = gaute.getSnapshot().interaction!;
  assert.deepEqual(first.readOrigin?.(first.id), { x: 180, y: 450 });
  clock.increment(300);
  gaute.setRoute('/prices');
  gaute.interactWith('filters');
  gaute.setRoute('/filters');
  const second = gaute.getSnapshot().interaction!;
  gaute.finishInteraction(first.id);
  clock.increment(GAUTE_SHEET_DURATION - 300);
  assert.equal(gaute.getSnapshot().interaction, second);
  gaute.finishInteraction(second.id);
  assert.equal(gaute.behavior.getSnapshot().phase, 'settling');
  gaute.setRoute('/prices');
  assert.equal(gaute.behavior.getSnapshot().owner, 'list');
});

test('background and reduced motion cancel launches without closing filters or reviving old timers', () => {
  for (const flags of [{ active: false }, { reduced: true }, { paused: true }]) {
    const clock = new SimulatedClock();
    const gaute = new GautePresence(new CompanionBehavior({ owner: 'map', clock }));
    gaute.interactWith('filters');
    gaute.setRoute('/filters');
    gaute.behavior.configure(flags);
    assert.equal(gaute.getSnapshot().interaction, undefined);
    assert.equal(gaute.getSnapshot().overlay, 'filters');
    gaute.setRoute('/explore');
    clock.increment(10000);
    assert.equal(gaute.getSnapshot().overlay, undefined);
    assert.equal(gaute.getSnapshot().interaction, undefined);
  }
});

test('the rising sheet carries Gaute into a held squash before releasing him into a full-sized landing', () => {
  const origin = { x: 150, y: 600 },
    anchor = { x: 346, y: 31 },
    destination = { x: 245, y: 140 };
  const frame = (p: number) =>
    gauteInteractionPose('filters', p, origin, anchor, destination, 8, 844);
  assert.equal(frame(0).y, origin.y);
  const carried = frame(0.1);
  assert.ok(carried.y < origin.y);
  assert.ok(Math.abs(carried.y - (gauteSheetTop(0.1, 844) - 4)) < 0.001);
  const squashed = frame(0.4);
  assert.equal(gauteSheetTop(0.4, 844), 0);
  assert.equal(squashed.scaleY, 0.24);
  assert.ok(squashed.scaleX > 1.5);
  assert.deepEqual(frame(0.499), squashed);
  assert.ok(frame(0.6).x > squashed.x && frame(0.6).y > squashed.y);
  assert.equal(frame(1).x, destination.x);
  assert.equal(frame(1).y, destination.y);
  assert.equal(frame(1).scaleX, 1);
  assert.equal(frame(1).scaleY, 1);
});

test('account dives shrink into the measured icon and reappear without a travel streak across the page', () => {
  const origin = { x: 180, y: 650 },
    anchor = { x: 346, y: 31 },
    destination = { x: 48, y: 150 };
  const dive = gauteInteractionPose('account', 0.459, origin, anchor, destination, 8, 844);
  assert.ok(Math.abs(dive.x - anchor.x) < 1);
  assert.ok(dive.scaleX < 0.07 && dive.opacity < 0.03);
  const hidden = gauteInteractionPose('account', 0.5, origin, anchor, destination, 8, 844);
  assert.equal(hidden.opacity, 0);
  for (const kind of ['account', 'filters'] as const)
    for (let i = 0; i <= 1000; i++) {
      const pose = gauteInteractionPose(kind, i / 1000, origin, anchor, destination, 8, 844);
      assert.ok(Object.values(pose).every(Number.isFinite));
      assert.ok(pose.scaleX > 0 && pose.scaleY > 0);
      assert.ok(pose.opacity >= 0 && pose.opacity <= 1);
    }
});

test('account pop-out begins at the profile picture center and lands on its upper edge', () => {
  const clock = new SimulatedClock();
  const gaute = new GautePresence(new CompanionBehavior({ owner: 'list', clock }));
  gaute.setRoute('/prices');
  gaute.interactWith('account');
  const rect = { left: 41, right: 97, top: 105, bottom: 161 };
  gaute.setProfileIcon(rect);
  gaute.setRoute('/account');
  assert.equal(gaute.getSnapshot().profileIcon, rect);
  const emergence = { x: 69, y: 133 },
    destination = { x: 69, y: 105 };
  const pop = gauteInteractionPose(
    'account',
    0.56,
    { x: 180, y: 500 },
    { x: 360, y: 31 },
    destination,
    8,
    844,
    emergence,
  );
  assert.equal(pop.x, emergence.x);
  assert.equal(pop.y, emergence.y);
  const end = gauteInteractionPose(
    'account',
    1,
    { x: 180, y: 500 },
    { x: 360, y: 31 },
    destination,
    8,
    844,
    emergence,
  );
  assert.equal(end.x, destination.x);
  assert.equal(end.y, destination.y);
  gaute.setRoute('/explore');
  gaute.setProfileIcon(rect);
  assert.equal(
    gaute.getSnapshot().profileIcon,
    undefined,
    'late profile measurements cannot revive the account screen',
  );
});

test('switching tabs commits immediately without awaiting native measurements or animation', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.attachMap(() => new Promise(() => {}));
  gaute.switchTab('tonight');
  assert.equal(gaute.getSnapshot().tab, 'tonight');
  assert.equal(gaute.mapActive(), false);
  assert.equal(gaute.mapVisible(), false);
  assert.equal(gaute.getSnapshot().flight?.to, 'tonight');
});

test('leaving the map captures the live avatar before unmounting', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  const detach = gaute.attachMap(() => pose);
  gaute.switchTab('list');
  detach();
  assert.equal(gaute.getSnapshot().mapAttached, false);
  assert.equal(gaute.getSnapshot().flight?.origin, pose);
});

test('rapid switches ignore stale animation completions', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.attachPage(() => ({ x: 200, y: 400 }));
  gaute.switchTab('tonight');
  const first = gaute.getSnapshot().flight!.id;
  gaute.switchTab('list');
  const second = gaute.getSnapshot().flight!.id;
  assert.equal(
    gaute.getSnapshot().flight?.origin,
    undefined,
    'an interrupted flight must continue from its visible pose',
  );
  gaute.finishFlight(first);
  assert.equal(gaute.getSnapshot().flight?.id, second);
  gaute.finishFlight(second);
  assert.equal(gaute.getSnapshot().flight, undefined);
  assert.equal(gaute.getSnapshot().tab, 'list');
});

test('returning map initializes behind the flight and captures a separate arrival', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.setRoute('/tonight');
  gaute.switchTab('map');
  const flight = gaute.getSnapshot().flight!;
  gaute.attachMap(() => pose);
  assert.equal(gaute.mapActive(), true);
  assert.equal(gaute.mapVisible(), false);
  gaute.captureArrival();
  assert.equal(gaute.getSnapshot().arrival, pose);
  assert.equal(gaute.getSnapshot().flight, flight, 'measurement must not restart the flight');
  gaute.finishFlight(flight.id);
  assert.equal(gaute.mapVisible(), true);
});

test('a late arrival cannot revive a completed flight or switch to another tab', async () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  let release!: (value: GauteMapPose) => void;
  gaute.setRoute('/prices');
  gaute.switchTab('map');
  gaute.attachMap(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  gaute.captureArrival();
  gaute.switchTab('tonight');
  release(pose);
  await flush();
  assert.equal(gaute.getSnapshot().arrival, undefined);
  assert.equal(gaute.getSnapshot().tab, 'tonight');
});

test('remounting replaces pending measurements without stale cleanup detaching the new map', async () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.setRoute('/prices');
  gaute.switchTab('map');
  const detach = gaute.attachMap(() => new Promise(() => {}));
  gaute.captureArrival();
  gaute.attachMap(() => pose);
  detach();
  gaute.captureArrival();
  await flush();
  assert.equal(gaute.getSnapshot().mapAttached, true);
  assert.equal(gaute.getSnapshot().arrival, pose);
});

test('opening another screen cancels the tab flight and stops the map actor', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.setRoute('/prices');
  gaute.switchTab('map');
  gaute.setRoute('/account');
  assert.equal(gaute.getSnapshot().flight, undefined);
  assert.equal(gaute.mapActive(), false);
  gaute.setRoute('/explore');
  assert.equal(gaute.mapVisible(), true);
});

test('a pause follows Gaute across screens without delaying tab changes', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.togglePause();
  gaute.switchTab('tonight');
  assert.equal(gaute.getSnapshot().tab, 'tonight');
  assert.equal(gaute.getSnapshot().paused, true);
  gaute.react('flip');
  assert.equal(gaute.getSnapshot().reaction, undefined);
  gaute.togglePause();
  gaute.finishFlight(gaute.getSnapshot().flight!.id);
  gaute.react('balance');
  assert.equal(gaute.getSnapshot().reaction?.mode, 'balance');
});

test('queue reactions reach the map actor without notifying screen subscribers per frame', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  const reactions: string[] = [];
  gaute.attachMap(
    () => pose,
    (mode) => reactions.push(mode),
  );
  gaute.react('flip');
  assert.deepEqual(reactions, ['flip']);
  gaute.switchTab('tonight');
  gaute.react('slide');
  assert.deepEqual(reactions, ['flip']);
});

test('flight dives into the source tab, crosses at tab height, then pops out at the destination', () => {
  const origin = { x: 120, y: 250 },
    entrance = { x: 60, y: 810 },
    exit = { x: 330, y: 810 },
    destination = { x: 330, y: 784 };
  assert.deepEqual(gauteFlightPose(0, origin, entrance, exit, destination), {
    ...origin,
    scale: 1,
    rotation: 0,
    opacity: 1,
  });
  const middle = gauteFlightPose(0.46, origin, entrance, exit, destination);
  assert.equal(middle.y, 810);
  assert.ok(middle.scale >= 0.5 && middle.scale <= 0.6);
  const pop = gauteFlightPose(0.75, origin, entrance, exit, destination);
  assert.ok(pop.y < destination.y - 20);
  const end = gauteFlightPose(1, origin, entrance, exit, destination);
  assert.equal(end.x, destination.x);
  assert.equal(end.y, destination.y);
  assert.equal(end.scale, 1);
  for (let i = 0; i <= 100; i++) {
    const frame = gauteFlightPose(i / 100, origin, entrance, exit, destination);
    assert.ok(Object.values(frame).every(Number.isFinite));
    assert.ok(frame.opacity > 0 && frame.scale > 0);
  }
});

test('tab anchors use measured controls and keep fallback positions within phones and desktops', () => {
  for (const width of [320, 390, 768, 1440])
    for (const tab of ['map', 'list', 'tonight', 'activity', 'community'] as const) {
      const point = gauteTabPoint(tab, width, 844, 34);
      assert.ok(point.x >= 24 && point.x <= width - 24);
      assert.ok(point.y < 844 - 34);
    }
  assert.deepEqual(
    gauteTabPoint('map', 390, 844, 0, { left: 10, right: 110, top: 790, bottom: 834 }),
    { x: 60, y: 816 },
  );
});

test('opening a screen during map arrival clears the old map landing point', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.setRoute('/prices');
  gaute.switchTab('map');
  gaute.attachMap(() => pose);
  gaute.captureArrival();
  assert.equal(gaute.getSnapshot().arrival, pose);
  gaute.setRoute('/account');
  assert.equal(gaute.getSnapshot().arrival, undefined);
  assert.equal(gaute.getSnapshot().flight, undefined);
});

test('queue reactions during a flight wait for the landing, while paused reactions are ignored', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  const reactions: string[] = [];
  gaute.attachMap(
    () => pose,
    (mode) => reactions.push(mode),
  );
  gaute.togglePause();
  gaute.react('flip');
  assert.deepEqual(reactions, []);
  gaute.togglePause();
  gaute.switchTab('tonight');
  gaute.react('flip');
  assert.equal(gaute.getSnapshot().reaction?.mode, 'flip');
  gaute.finishFlight(gaute.getSnapshot().flight!.id);
  assert.equal(gaute.getSnapshot().reaction?.mode, 'flip');
});

test('slow map mounting keeps the flight at the dock until its landing is ready', () => {
  const clock = new SimulatedClock();
  const gaute = new GautePresence(new CompanionBehavior({ owner: 'list', clock }));
  gaute.setRoute('/prices');
  gaute.attachPage(() => ({ x: 230, y: 480 }));
  gaute.switchTab('map');
  const id = gaute.getSnapshot().flight!.id;
  assert.deepEqual(gaute.getSnapshot().flight?.readOrigin?.(id), { x: 230, y: 480 });
  gaute.setRoute('/explore');
  clock.increment(3000);
  gaute.finishFlight(id);
  assert.equal(gaute.getSnapshot().flight?.id, id);
  assert.equal(gaute.behavior.getSnapshot().phase, 'navigating');
  assert.equal(gaute.mapVisible(), false);
  gaute.attachMap(() => pose);
  assert.equal(gaute.getSnapshot().arrival, pose);
  gaute.finishFlight(id);
  assert.equal(gaute.mapVisible(), true);
  assert.equal(gaute.behavior.getSnapshot().phase, 'settling');
});

test('map remounts restore the last geographic position without per-frame store notifications', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  let notifications = 0;
  gaute.subscribe(() => notifications++);
  gaute.rememberMapFrame(pose.frame);
  assert.deepEqual(gaute.getMapCoordinate(), pose.frame.coordinate);
  assert.equal(notifications, 0);
});

test('a delayed or superseded sheet host cannot hide the current renderer', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.attachMap(() => pose);
  gaute.interactWith('filters');
  const oldId = gaute.getSnapshot().interaction!.id;
  gaute.setRoute('/filters');
  gaute.setRoute('/explore');
  gaute.interactWith('route');
  gaute.setRoute('/route');
  const id = gaute.getSnapshot().interaction!.id;
  gaute.mountSheet('filters', oldId);
  gaute.mountSheet('route', oldId);
  assert.equal(gaute.mapVisible(), true);
  assert.equal(gaute.companionLayer(), 'app');
  gaute.mountSheet('route', id);
  assert.equal(gaute.companionLayer(), 'route');
  assert.equal(gaute.mapVisible(), false);
  gaute.setRoute('/prices');
  assert.equal(gaute.companionLayer(), 'app');
  gaute.mountSheet('route', id);
  assert.equal(gaute.companionLayer(), 'app');
});

test('pausing while a sheet loads preserves the source until a static destination is ready', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.attachMap(() => pose);
  gaute.interactWith('filters');
  gaute.setRoute('/filters');
  gaute.setPaused(true);
  assert.equal(gaute.getSnapshot().interaction, undefined);
  assert.equal(gaute.mapVisible(), true);
  assert.equal(gaute.companionLayer(), 'app');
  gaute.mountSheet('filters');
  assert.equal(gaute.mapVisible(), false);
  assert.equal(gaute.companionLayer(), 'filters');
  assert.equal(gaute.behavior.getSnapshot().phase, 'paused');
});

test('tab and sheet presses transfer a UI origin reader without executing it on JavaScript', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'list', clock: new SimulatedClock() }),
  );
  gaute.setRoute('/prices');
  let ui = false;
  let reads = 0;
  const capture: GautePageCapture = () => {
    assert.equal(ui, true, 'A congested UI thread must not block the router press handler');
    reads++;
    return { x: 180, y: 450 };
  };
  const detach = gaute.attachPage(capture);
  gaute.prepare();
  gaute.switchTab('tonight');
  const flight = gaute.getSnapshot().flight!;
  assert.equal(reads, 0);
  assert.equal(flight.readOrigin, capture);
  // The renderer may sample after the old page has detached during navigation.
  detach();
  ui = true;
  assert.deepEqual(flight.readOrigin?.(flight.id), { x: 180, y: 450 });
  ui = false;
  gaute.finishFlight(flight.id);
  gaute.setRoute('/tonight');
  gaute.attachPage(capture);
  for (const kind of ['account', 'filters', 'route', 'invite'] as const) {
    gaute.interactWith(kind);
    const interaction = gaute.getSnapshot().interaction!;
    assert.equal(reads, 1, 'Each navigation remains independent of UI sampling');
    assert.equal(interaction.readOrigin, capture);
    gaute.finishInteraction(interaction.id);
  }
});
