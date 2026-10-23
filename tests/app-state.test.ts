import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppStore, sharedState } from '../src/lib/app-state';
import type { SharedQueueSync } from '../src/lib/shared-queue';
import type { Venue } from '../src/lib/domain';

const venue: Venue = {
  id: 'oslo-selector-pub',
  city: 'oslo',
  name: 'Selector pub',
  address: 'Street',
  latitude: 59.9,
  longitude: 10.7,
  offers: [],
};
function mount() {
  const writes: [string, unknown][] = [];
  const shared = {
    session: null,
    readonly: false,
    savedGroups: [],
    status: 'personal',
    pending: 0,
    error: '',
  } as unknown as SharedQueueSync;
  const store = createAppStore({
    shared,
    readState: async () => null,
    writeState: async (key, value) => {
      writes.push([key, value]);
    },
    record() {},
    profileName: () => '',
    onAdd() {},
    planReadable: () => true,
    flushPlan: async () => {},
    flushVisibility: async () => {},
    setShowRestrictedVenues() {},
  });
  return { store, shared, writes };
}

test('retained session actions read current readiness and plan, without being recreated', () => {
  const { store } = mount();
  const { add, toggle, countBeer, remove } = store.getState();
  assert.throws(() => add(venue), /still loading/);
  store.setState({ ready: true });
  add(venue);
  add(venue);
  assert.equal(store.getState().plan.length, 1);
  const id = store.getState().plan[0].id;
  countBeer(id, 1);
  countBeer(id, 1);
  assert.equal(Object.values(store.getState().plan[0].beerCounts!)[0], 2);
  toggle(id);
  assert.equal(store.getState().plan[0].done, true);
  assert.equal(store.getState().add, add);
  remove(id);
  assert.deepEqual(store.getState().plan, []);
});

test('session stores are scoped and metadata updates preserve action identities and empty references', () => {
  const first = mount(),
    second = mount();
  const before = first.store.getState();
  first.store.setState({ ready: true, ...sharedState(first.shared) });
  assert.equal(first.store.getState().groupMembers, before.groupMembers);
  assert.equal(first.store.getState().groupNotifications, before.groupNotifications);
  assert.equal(first.store.getState().sharedRoutes, before.sharedRoutes);
  assert.equal(first.store.getState().createShared, before.createShared);
  first.store.getState().add(venue);
  assert.equal(second.store.getState().plan.length, 0);
  assert.equal(second.store.getState().ready, false);
});

test('city actions persist choices in order and shared read-only state blocks plan additions', async () => {
  const { store, shared, writes } = mount();
  store.getState().setCity('lund');
  store.getState().setCity('oslo');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(writes, [
    ['city', 'lund'],
    ['city', 'oslo'],
  ]);
  assert.equal(store.getState().cityChosen, true);
  store.setState({ ready: true });
  Object.assign(shared, { readonly: true });
  assert.throws(() => store.getState().add(venue), /view-only/);
  assert.equal(store.getState().plan.length, 0);
});
