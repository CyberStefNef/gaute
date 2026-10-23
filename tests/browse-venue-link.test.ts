import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { DEFAULT_MAP_FILTERS } from '../src/lib/map-filters';

function mount({
  id = 'linked',
  focused = true,
  status = 'found',
  restricted = false,
  venue = { id: 'linked', latitude: 59.9, longitude: 10.7 } as any,
} = {}) {
  const calls: [string, any][] = [];
  const effects: (() => void | (() => void))[] = [];
  const setter = (name: string) => (value?: unknown) => calls.push([name, value]);
  const jsx = (type: unknown, props: any) => ({ type, props });
  const model = Object.fromEntries(
    [
      'setCity',
      'setSelected',
      'setMapTarget',
      'setQuery',
      'setFilters',
      'setFocus',
      'setLocationMessage',
      'interactWithMap',
    ].map((name) => [name, setter(name)]),
  );
  const mocks: Record<string, any> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react: { useEffect: (effect: () => void) => effects.push(effect) },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    'expo-router': {
      router: { setParams: setter('params') },
      useIsFocused: () => focused,
      useLocalSearchParams: () => ({ venue: id }),
    },
    '@/lib/browse-context': { useBrowse: () => ({ ...model, t: (s: string) => s }) },
    '@/lib/cities': { cityForVenue: () => ({ id: 'oslo' }) },
    '@/lib/map-filters': { DEFAULT_MAP_FILTERS },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open: setter('open') }) },
    '@/lib/use-linked-venue': {
      useLinkedVenue: (value: unknown) => {
        calls.push(['link', value]);
        return { venue, status, retry: setter('retry') };
      },
    },
    '@/lib/store': {
      useStore: () => ({ showRestrictedVenues: false, setCity: setter('setCity') }),
    },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    '@/lib/venue-access': { visibleVenue: () => !restricted },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
  };
  const module = { exports: {} as { BrowseVenueLink: () => any } };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/components/browse-venue-link.tsx', 'utf8'), {
      loader: 'tsx',
      jsx: 'automatic',
      format: 'cjs',
    }).code,
  )(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
  );
  const tree = module.exports.BrowseVenueLink();
  const cleanups = effects.map((effect) => effect());
  return { calls, tree, cleanup: () => cleanups.forEach((cleanup) => cleanup?.()) };
}

test('a map link selects its venue, resets filters and focuses its coordinates', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const view = mount();
  t.mock.timers.tick(0);
  assert.ok(view.calls.some(([key, value]) => key === 'setCity' && value === 'oslo'));
  assert.ok(view.calls.some(([key, value]) => key === 'setSelected' && value === 'linked'));
  assert.ok(
    view.calls.some(([key, value]) => key === 'setFilters' && value === DEFAULT_MAP_FILTERS),
  );
  assert.deepEqual(view.calls.find(([key]) => key === 'setFocus')?.[1], {
    latitude: 59.9,
    longitude: 10.7,
  });
  assert.deepEqual(view.calls.at(-1), ['params', { venue: undefined }]);
});

test('switching away from the map cancels pending link work and leaves hidden links inactive', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = mount();
  pending.cleanup();
  t.mock.timers.tick(0);
  assert.deepEqual(pending.calls, [['link', 'linked']]);
  const hidden = mount({ focused: false });
  t.mock.timers.tick(0);
  assert.deepEqual(hidden.calls, [['link', undefined]]);
  assert.equal(hidden.tree, null);
});

test('a restricted map link opens the venue detail without changing browse filters', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const view = mount({ restricted: true });
  t.mock.timers.tick(0);
  assert.deepEqual(view.calls.at(-1), [
    'open',
    { pathname: '/venue/[id]', params: { id: 'linked' } },
  ]);
  assert.ok(!view.calls.some(([key]) => key === 'setFilters'));
});

test('failed links keep the offline recovery action available', () => {
  const view = mount({ status: 'failed', venue: null });
  const button = view.tree.props.children[1];
  button.props.onPress();
  assert.deepEqual(view.calls.at(-1), ['retry', undefined]);
});
