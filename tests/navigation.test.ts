import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulatedClock } from 'xstate';
import { CompanionBehavior } from '@gaute/companion-engine';
import {
  APP_PATHS,
  TAB_PATHS,
  isAppPath,
  tabForPath,
  sheetForPath,
  primaryTabForPath,
  primaryNavigationEntry,
  screenParentPath,
  primaryNavigationSelection,
  TAB_ORDER,
} from '../src/lib/navigation';
import { GautePresence } from '../src/lib/gaute-presence';

function createPrimaryNavigationTracker() {
  let previous: ReturnType<typeof primaryNavigationSelection> | undefined;
  return {
    visit(key: string, path: string, mode?: string) {
      previous = primaryNavigationSelection(previous, { key, path, mode });
      return previous.selected;
    },
  };
}

test('app-shell matching covers direct entries without exposing unknown or private paths', () => {
  for (const path of [
    '/',
    ...APP_PATHS,
    '/venue/example',
    '/venue/example/',
    '/event/example',
    '/event/example/',
  ])
    assert.equal(isAppPath(path), true, path);
  for (const path of [
    '/unknown',
    '/api/catalogue',
    '/updates/current',
    '/venue',
    '/venue/a/b',
    '/event',
    '/event/a/b',
    '/friends/private',
    '/social-safety/private',
  ])
    assert.equal(isAppPath(path), false, path);
});

test('canonical tab URLs select the correct behavior owner on cold entry', () => {
  for (const [tab, path] of Object.entries(TAB_PATHS)) {
    const gaute = new GautePresence(
      new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
    );
    gaute.setRoute(path);
    assert.equal(tabForPath(path), tab);
    assert.equal(gaute.getSnapshot().tab, tab);
    assert.equal(gaute.behavior.getSnapshot().owner, tab);
    assert.equal(gaute.mapActive(), tab === 'map');
    assert.equal(gaute.getSnapshot().flight, undefined);
  }
});

test('committing a tab URL preserves its existing flight instead of canceling or restarting it', () => {
  const gaute = new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
  );
  gaute.switchTab('list');
  const flight = gaute.getSnapshot().flight;
  gaute.setRoute('/prices');
  assert.equal(gaute.getSnapshot().flight, flight);
  gaute.setRoute('/account');
  assert.equal(gaute.getSnapshot().flight, undefined);
  gaute.setRoute('/prices');
  assert.equal(gaute.getSnapshot().flight, undefined);
  assert.equal(gaute.behavior.getSnapshot().owner, 'list');
});

test('all routed sheets keep one owner and restore the source tab on dismissal', () => {
  for (const kind of ['filters', 'route', 'invite'] as const) {
    const gaute = new GautePresence(
      new CompanionBehavior({ owner: 'map', clock: new SimulatedClock() }),
    );
    gaute.setRoute('/tonight');
    gaute.interactWith(kind);
    const interaction = gaute.getSnapshot().interaction;
    gaute.setRoute('/' + kind);
    assert.equal(sheetForPath('/' + kind), kind);
    assert.equal(gaute.getSnapshot().interaction, interaction);
    assert.equal(gaute.behavior.getSnapshot().owner, '/' + kind);
    gaute.finishInteraction(interaction!.id);
    assert.equal(gaute.getSnapshot().overlay, kind);
    gaute.setRoute('/tonight');
    assert.equal(gaute.getSnapshot().overlay, undefined);
    assert.equal(gaute.behavior.getSnapshot().owner, 'tonight');
  }
});

test('resource screens and local pickers are not classified as tabs or rising sheets', () => {
  for (const path of [
    '/venue/example',
    '/account',
    '/settings',
    '/notifications',
    '/queue-map',
    '/scan',
    '/join',
  ]) {
    assert.equal(tabForPath(path), undefined);
    assert.equal(sheetForPath(path), undefined);
  }
});

test('ordinary pages retain clear primary ownership and cold back destinations', () => {
  assert.equal(primaryTabForPath('/social-inbox'), 'community');
  assert.equal(primaryTabForPath('/activity'), 'community');
  assert.equal(primaryTabForPath('/prices'), 'map');
  assert.equal(primaryTabForPath('/friend-places'), 'community');
  assert.equal(primaryTabForPath('/social-map', 'mine'), undefined);
  assert.equal(primaryTabForPath('/social-map'), 'community');
  assert.equal(primaryTabForPath('/settings'), undefined);
  assert.equal(primaryTabForPath('/community'), 'community');
  assert.equal(screenParentPath('/social-inbox'), '/community');
  assert.equal(screenParentPath('/social-map', 'mine'), '/account');
  assert.equal(screenParentPath('/social-notifications'), '/social-inbox');
  assert.equal(screenParentPath('/my-data'), '/account');
});

test('shared resource details preserve their entry section across Back and distinct visits', () => {
  const nav = createPrimaryNavigationTracker();
  assert.equal(nav.visit('prices', '/prices'), 'map');
  assert.equal(nav.visit('venue-from-prices', '/venue/example'), 'map');
  assert.equal(nav.visit('account', '/account'), undefined);
  assert.equal(nav.visit('venue-from-prices', '/venue/example'), 'map');
  assert.equal(nav.visit('community', '/friends'), 'community');
  assert.equal(nav.visit('places', '/friend-places'), 'community');
  assert.equal(nav.visit('venue-from-friends', '/venue/example'), 'community');
  assert.equal(nav.visit('event-from-friends', '/event/example'), 'community');
  assert.equal(nav.visit('venue-from-friends', '/venue/example'), 'community');
  assert.equal(nav.visit('personal-places', '/social-map', 'mine'), undefined);
  assert.equal(nav.visit('venue-from-account', '/venue/example'), undefined);
});

test('cold resources use canonical sections and focused sheets preserve the source context', () => {
  assert.equal(createPrimaryNavigationTracker().visit('cold-venue', '/venue/example'), 'map');
  assert.equal(createPrimaryNavigationTracker().visit('cold-event', '/event/example'), 'community');
  const nav = createPrimaryNavigationTracker();
  nav.visit('tonight', '/tonight');
  nav.visit('route-sheet', '/route');
  assert.equal(nav.visit('venue-from-route', '/venue/example'), 'tonight');
});

test('three tabs separate discovery, the active outing and the community', () => {
  assert.deepEqual(Object.values(TAB_PATHS), ['/explore', '/prices', '/tonight', '/community']);
  // The price list is Explore's other view and has no button of its own.
  assert.deepEqual([...TAB_ORDER], ['map', 'tonight', 'community']);
  for (const path of ['/calendar', '/ask-friends', '/event-invite', '/manage-friends', '/friends'])
    assert.equal(primaryTabForPath(path), 'community');
  assert.equal(primaryTabForPath('/popular-places'), 'map');
  assert.equal(primaryTabForPath('/social-notifications'), 'community');
  assert.equal(screenParentPath('/calendar'), '/community?section=activity');
  assert.equal(screenParentPath('/event/example'), '/community?section=activity');
  const nav = createPrimaryNavigationTracker();
  nav.visit('tonight', '/tonight');
  assert.equal(nav.visit('tonight-venue', '/venue/example'), 'tonight');
  nav.visit('community', '/community');
  assert.equal(nav.visit('community-event', '/event/example'), 'community');
  assert.equal(nav.visit('tonight-venue', '/venue/example'), 'tonight');
});

test('resource provenance ignores mismatched pathname and stack-state transition frames', () => {
  const nav = createPrimaryNavigationTracker();
  const prices = { key: 'tabs', name: '(tabs)' };
  const oldVenue = { key: 'prices-venue', name: 'venue/[id]', params: { id: 'example' } };
  nav.visit('tabs', '/prices');
  assert.equal(primaryNavigationEntry('/venue/example', prices), undefined);
  const first = primaryNavigationEntry('/venue/example', oldVenue)!;
  assert.equal(nav.visit(first.key, first.path), 'map');
  nav.visit('tabs', '/tonight');
  assert.equal(primaryNavigationEntry('/venue/example', prices), undefined);
  const second = primaryNavigationEntry('/venue/example', {
    ...oldVenue,
    key: 'tonight-venue',
  })!;
  assert.equal(nav.visit(second.key, second.path), 'tonight');
  assert.equal(primaryNavigationEntry('/venue/other', oldVenue), undefined);
  assert.equal(primaryNavigationEntry('/tonight', oldVenue), undefined);
  assert.equal(primaryNavigationEntry('/account', prices), undefined);
  assert.equal(isAppPath('/recaps'), false);
});

test('navigation entry resolves nested Expo wrappers but retains the application tab group', () => {
  const venue = { key: 'actual-venue', name: 'venue/[id]', params: { id: 'example' } };
  const wrapped = {
    key: '__root:0',
    name: '__root',
    state: {
      index: 1,
      routes: [
        {
          key: 'tabs',
          name: '(tabs)',
          state: { index: 0, routes: [{ key: 'prices', name: 'prices' }] },
        },
        venue,
      ],
    },
  };
  assert.deepEqual(primaryNavigationEntry('/venue/example', wrapped), {
    key: 'actual-venue',
    path: '/venue/example',
    mode: undefined,
  });
  assert.equal(
    primaryNavigationEntry('/prices', {
      ...wrapped,
      state: { ...wrapped.state, index: 0 },
    })?.key,
    'tabs',
  );
});
