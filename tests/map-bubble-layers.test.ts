import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { mapBubbleData, mapBubbleLayers, supportsMapBubble } from '../src/lib/map-bubble-layers';
import { mapMarkerBounds, mapMarkerLayout } from '../src/lib/map-markers';
import { THEME } from '../src/lib/theme';
import type { MapGroup, MapVenuePoint } from '../src/lib/map-points';

const group = (id = 'a', count = 1): MapGroup<MapVenuePoint> => {
  const point: MapVenuePoint = {
    venue: { id, name: id, address: '', latitude: 59.91, longitude: 10.75, offers: [] },
    offer: {
      id: 'offer',
      beer: 'Lager',
      price: 79,
      ml: 500,
      currency: 'NOK',
      checkedAt: '2026-10-22',
      condition: 'Regular',
      sourceKind: 'menu',
    },
  };
  return { point, count, members: [point] };
};

test('price symbols preserve the existing geographic pill and badge positions', () => {
  for (const label of ['9', '79', '100', '1,200.5']) {
    for (const count of [1, 5, 99, 5198]) {
      const data = mapBubbleData([group('bar', count)], () => label, 'bar');
      const feature = data.features[0];
      const props = feature.properties!;
      const layout = mapMarkerLayout(label, count);
      const bounds = mapMarkerBounds(label, count);
      assert.deepEqual(feature.geometry.coordinates, [10.75, 59.91]);
      assert.equal(feature.id, 'bar');
      assert.equal(props.label, label);
      assert.equal(props.count, count);
      assert.equal(props.selected, true);
      assert.deepEqual(props.offset, [
        (bounds.left + bounds.right) / 2,
        (bounds.top + bounds.bottom) / 2,
      ]);
      assert.deepEqual(props.badgeOffset, [
        layout.badgeLeft + layout.countWidth / 2 - layout.width / 2,
        7 - layout.height / 2,
      ]);
      assert.ok(
        !('members' in props),
        'do not send whole cluster member objects to the native renderer',
      );
    }
  }
});

test('native layer styles validate against MapLibre and keep selected bubbles above ordinary bubbles', () => {
  for (const colors of [THEME.light, THEME.dark]) {
    const layers = mapBubbleLayers(colors);
    const errors = validateStyleMin({
      version: 8,
      glyphs: 'https://example.org/fonts/{fontstack}/{range}.pbf',
      sources: { 'gaute-bubbles': { type: 'geojson', data: mapBubbleData([group()], () => '79') } },
      layers,
    });
    assert.deepEqual(
      errors.map((error) => error.message),
      [],
    );
    assert.equal(layers.length, 4, 'native view count does not grow with the number of bubbles');
    assert.match(layers[0].id, /ordinary/);
    assert.match(layers.at(-1)!.id, /selected/);
  }
});

test('unpriced places stay distinct and preliminary or conditional prices never become native price symbols', () => {
  const unpriced = group('unpriced');
  delete unpriced.point.offer;
  const estimated = group('estimate');
  estimated.point.offer = {
    ...estimated.point.offer!,
    priceEstimate: {
      low: 50,
      high: 100,
      confidence: 'low',
      basis: 'Context',
      sources: ['https://example.org'],
    },
  };
  const conditional = group('conditional');
  conditional.point.comparisonEligible = false;
  assert.equal(supportsMapBubble(estimated, '~79'), false);
  assert.equal(supportsMapBubble(conditional, '79'), false);
  const data = mapBubbleData([unpriced, group('priced'), estimated, conditional], () => '79');
  assert.deepEqual(
    data.features.map((feature) => feature.id),
    ['unpriced', 'priced'],
  );
  assert.equal(data.features[0].properties!.image, 'gaute-place');
  assert.equal(data.features[0].properties!.label, '');
  assert.deepEqual(data.features[0].properties!.offset, [0, 0]);
  assert.equal(supportsMapBubble(unpriced, 'a long venue name'.repeat(20)), true);
  assert.equal(
    supportsMapBubble(group(), '9'.repeat(17)),
    false,
    'unusual labels retain the view renderer',
  );
});

test('every supported native bubble image is bundled and matches the clustering footprint', () => {
  const source = readFileSync('src/lib/map-bubble-images.ts', 'utf8');
  for (let length = 1; length <= 16; length++) {
    for (const count of [1, 5, 99, 5198, 9999999]) {
      const feature = mapBubbleData([group('a', count)], () => '9'.repeat(length)).features[0];
      const props = feature.properties!;
      for (const key of [props.image, ...(count > 1 ? [props.badgeImage] : [])]) {
        assert.ok(source.includes(`'${key}'`), key);
        const path = `assets/map-bubbles/${key.slice('gaute-'.length)}.png`;
        assert.ok(existsSync(path), path);
        const png = readFileSync(path);
        const expected = Number(key.match(/\d+$/)?.[0]);
        assert.equal(
          png.readUInt32BE(16),
          expected + 8,
          'four-pixel gutters preserve the visible width',
        );
      }
    }
  }
});

test('native bubble source presses select the current group once and stop the background map action', () => {
  const groups = [group('a', 3), group('b')];
  const actions: string[] = [];
  const jsx = (type: unknown, props: any) => ({ type, props });
  const source = new URL('../src/components/native-map-bubbles.tsx', import.meta.url);
  const module = { exports: {} as { NativeMapBubbles: (props: any) => any } };
  const mocks: Record<string, unknown> = {
    react: { useMemo: (read: () => unknown) => read() },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@maplibre/maplibre-react-native': {
      GeoJSONSource: 'Source',
      Images: 'Images',
      Layer: 'Layer',
    },
    '@/lib/appearance': { useAppTheme: () => ({ colors: THEME.light }) },
    '@/lib/map-bubble-layers': { mapBubbleData, mapBubbleLayers },
    '@/lib/map-bubble-images': { mapBubbleImages: {} },
  };
  const fallback = createRequire(source);
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'cjs' })
      .code,
  )((id: string) => (id in mocks ? mocks[id] : fallback(id)), module, module.exports);
  const tree = module.exports.NativeMapBubbles({
    groups,
    label: () => '79',
    onSelect: (value: MapGroup<MapVenuePoint>) => actions.push(value.point.venue.id),
  });
  const nativeSource = tree.props.children.find((child: any) => child.type === 'Source');
  assert.deepEqual(nativeSource.props.hitbox, { top: 22, right: 22, bottom: 22, left: 22 });
  let stopped = 0;
  nativeSource.props.onPress({
    stopPropagation: () => stopped++,
    nativeEvent: { features: [{ properties: { venueId: 'a' } }, { properties: { venueId: 'a' } }] },
  });
  assert.deepEqual(actions, ['a']);
  assert.equal(stopped, 1);
  nativeSource.props.onPress({
    stopPropagation: () => stopped++,
    nativeEvent: { features: [{ id: 'removed-venue' }] },
  });
  assert.deepEqual(actions, ['a'], 'late native hits cannot select an obsolete venue');
});
