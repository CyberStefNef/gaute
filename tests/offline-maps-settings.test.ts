import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as cities from '../src/lib/cities';

function flatten(node: any): any[] {
  if (!node) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  return [node, ...flatten(node.children)];
}
test('offline settings retain deletion controls for retired or previously unknown archived cities', () => {
  const previous = cities.CITY_IDS.map((id) => cities.CITIES[id]);
  const removed: string[] = [];
  const asset = { path: 'saved', bytes: 10, sha256: 'a'.repeat(64) };
  const state = {
    ready: true,
    cities: { malmo: asset, 'archived-city-9': asset },
    shared: { version: 'old' },
    manifest: {
      version: 'new',
      cities: { oslo: asset, malmo: asset },
      resources: asset,
      overview: asset,
    },
  };
  const module = { exports: {} as any };
  const mocks: Record<string, unknown> = {
    react: {
      useState: (value: unknown) => [value, () => {}],
      createElement: (type: string, props: unknown, ...children: unknown[]) => ({
        type,
        props,
        children,
      }),
    },
    '../../THIRD_PARTY_NOTICES.json': {},
    'react-native': { View: 'View' },
    './ui/menu-list': { MenuList: 'MenuList', MenuListItem: 'MenuListItem' },
    './plan-options': { PlanOptions: 'PlanOptions' },
    './ui/card': { Card: 'Card' },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
    './ui/icon': { Icon: 'Icon' },
    'lucide-react-native/icons/download': { __esModule: true, default: 'Download' },
    'lucide-react-native/icons/refresh-cw': { __esModule: true, default: 'Refresh' },
    'lucide-react-native/icons/trash': { __esModule: true, default: 'Delete' },
    'lucide-react-native/icons/x': { __esModule: true, default: 'Cancel' },
    'lucide-react-native/icons/info': { __esModule: true, default: 'Info' },
    '@/lib/cities': cities,
    '@/lib/offline-maps': {
      useOfflineMaps: () => state,
      offlineMaps: {
        remove: (id: string) => {
          removed.push(id);
        },
        cancel() {},
        refresh() {},
      },
    },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    '@/lib/use-cities-revision': { useCitiesRevision: cities.getCitiesRevision },
  };
  const code = transformSync(readFileSync('src/components/offline-maps-settings.tsx', 'utf8'), {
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
    mocks.react,
  );
  try {
    cities.installCatalogueCities({
      cities: [{ ...cities.BOOTSTRAP_CITIES.oslo, localName: 'Renamed Oslo' }],
    });
    const nodes = flatten(module.exports.OfflineMapsSettings());
    assert.ok(nodes.includes('Renamed Oslo'));
    assert.ok(nodes.includes('Malmö'));
    assert.ok(nodes.includes('archived-city-9'));
    for (const name of ['Malmö', 'archived-city-9']) {
      const button = nodes.find(
        (node) =>
          node.type === 'Button' &&
          node.props?.accessibilityLabel === 'Delete downloaded map: ' + name,
      );
      assert.ok(button);
      button.props.onPress();
    }
    assert.deepEqual(removed, ['malmo', 'archived-city-9']);
    assert.equal(
      nodes.filter(
        (node) =>
          node.type === 'Button' && node.props?.accessibilityLabel?.startsWith('Download map:'),
      ).length,
      1,
      'only the active city can be downloaded again',
    );
  } finally {
    cities.installCatalogueCities({ cities: previous });
  }
});
