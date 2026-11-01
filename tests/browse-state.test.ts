import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowseStore } from '../src/lib/browse-state';
import type { useAppNavigation } from '../src/lib/use-app-navigation';
import type { Venue } from '../src/lib/domain';

function mount(getPosition = async () => ({ latitude: 59.91, longitude: 10.75 })) {
  const calls: unknown[] = [];
  const navigation = { open: (...args: unknown[]) => calls.push(args) } as unknown as ReturnType<
    typeof useAppNavigation
  >;
  const store = createBrowseStore({
    navigation,
    setCity: (city) => calls.push(['city', city]),
    getPosition,
  });
  return { store, calls };
}

test('tab round trips preserve browse controls and stable actions without publishing unchanged state', () => {
  const { store, calls } = mount();
  const { setQuery, setOverview, selectTab } = store.getState();
  let notifications = 0;
  store.subscribe(() => notifications++);
  setQuery('Oslo');
  setQuery('Oslo');
  assert.equal(notifications, 1, 'Repeated control values do not notify subscribers');
  selectTab('tonight');
  selectTab('list');
  assert.equal(notifications, 1, 'Routing alone does not publish browse state');
  assert.equal(store.getState().query, 'Oslo');
  assert.equal(store.getState().setQuery, setQuery);
  setOverview((value) => value + 1);
  setOverview((value) => value + 1);
  assert.equal(store.getState().overview, 2);
  assert.deepEqual(calls.slice(0, 2), [
    ['/tonight', 'navigate'],
    ['/prices', 'navigate'],
  ]);
});

test('showing a venue selects the persistent map and coordinates while retaining other controls', () => {
  const { store, calls } = mount();
  store.getState().setQuery('Pils');
  const venue: Venue = {
    id: 'oslo-pub',
    city: 'oslo',
    name: 'Pub',
    address: '',
    latitude: 59.9,
    longitude: 10.7,
    offers: [],
  };
  store.getState().showOnMap(venue);
  assert.equal(store.getState().selected, venue.id);
  assert.equal(store.getState().mapTarget, venue);
  assert.equal(store.getState().query, 'Pils');
  assert.deepEqual(store.getState().focus, { latitude: 59.9, longitude: 10.7 });
  assert.deepEqual(calls.at(-1), ['/explore', 'navigate']);
  store.getState().dismissSelection();
  assert.equal(store.getState().selected, undefined);
  assert.equal(store.getState().mapTarget, undefined);
});

test('location success and failure always release the pending state', async () => {
  const { store } = mount();
  await store.getState().locate();
  assert.equal(store.getState().sort, 'nearby');
  assert.equal(store.getState().locating, false);
  const failed = mount(async () => {
    throw Error('Location denied');
  });
  await failed.store.getState().locate();
  assert.equal(failed.store.getState().locating, false);
  assert.equal(failed.store.getState().locationMessage, 'Location denied');
});
