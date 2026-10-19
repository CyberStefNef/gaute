import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulatedClock } from 'xstate';
import { CompanionBehavior } from '@gaute/companion-engine';
import { APP_PATHS, TAB_PATHS, isAppPath, tabForPath, sheetForPath } from '../src/lib/navigation';
import { GautePresence } from '../src/lib/gaute-presence';

test('app-shell matching covers direct entries without exposing unknown or private paths', () => {
  for (const path of ['/', ...APP_PATHS, '/venue/example', '/venue/example/'])
    assert.equal(isAppPath(path), true, path);
  for (const path of ['/unknown', '/api/catalogue', '/updates/current', '/venue', '/venue/a/b'])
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
