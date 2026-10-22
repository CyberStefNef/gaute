import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const flatten = (node: any): any[] =>
  !node ? [] : Array.isArray(node) ? node.flatMap(flatten) : [node, ...flatten(node.children)];
test('map status explains missing offline city archives and exposes retry for an outdated manifest', () => {
  const state: any = {
    ready: true,
    online: false,
    refreshing: false,
    manifest: { cities: { oslo: {} } },
    shared: { version: 'old' },
    cities: { malmo: {} },
  };
  let retries = 0;
  const react = {
    createElement: (type: string, props: unknown, ...children: unknown[]) => ({
      type,
      props,
      children,
    }),
  };
  const mocks: Record<string, unknown> = {
    'react-native': { ActivityIndicator: 'Loading', View: 'View' },
    '@/lib/offline-maps': {
      useOfflineMaps: () => state,
      offlineMaps: {
        refresh: () => {
          retries++;
        },
      },
    },
    '@/lib/appearance': { useAppTheme: () => ({ colors: { primary: 'purple' } }) },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
  };
  const module = { exports: {} as any };
  const code = transformSync(readFileSync('src/components/map-load-status.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'transform',
  }).code;
  new Function('require', 'module', 'exports', 'React', code)(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
    react,
  );
  const status = module.exports.MapLoadStatus;
  const offline = flatten(status({ city: 'oslo' }));
  assert.ok(offline.includes('Download a city to use its map without internet.'));
  assert.equal(offline.filter((node) => node.type === 'Loading').length, 0);
  assert.equal(status({ city: 'malmo' }), null, 'an installed city remains usable offline');
  state.online = true;
  state.error = 'Request failed';
  const outdated = flatten(status({ city: 'new-city-7' }));
  assert.ok(
    outdated.includes('Map downloads are unavailable. Check your connection and try again.'),
  );
  assert.equal(outdated.filter((node) => node.type === 'Loading').length, 0);
  outdated.find((node) => node.type === 'Button').props.onPress();
  assert.equal(retries, 1);
  state.refreshing = true;
  const retrying = flatten(status({ city: 'new-city-7' }));
  assert.ok(retrying.includes('Loading map…'));
  assert.equal(retrying.filter((node) => node.type === 'Loading').length, 1);
  state.refreshing = false;
  state.manifest.cities['new-city-7'] = {};
  assert.equal(status({ city: 'new-city-7' }), null);
});
