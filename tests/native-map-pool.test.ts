import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import * as React from 'react';
import type { MarkerProps } from '@maplibre/maplibre-react-native';

type MarkerElement = React.ReactElement<MarkerProps>;

function pool(platform = 'ios') {
  let state: unknown;
  let initialized = false;
  let changed = false;
  const source = new URL('../src/components/map-marker-pool.tsx', import.meta.url);
  const module = { exports: {} as { MapMarkerPool: React.FunctionComponent } };
  const mocks: Record<string, unknown> = {
    react: {
      ...React,
      useState(initial: unknown) {
        if (!initialized) {
          state = initial;
          initialized = true;
        }
        return [
          state,
          (next: unknown) => {
            state = next;
            changed = true;
          },
        ];
      },
    },
    'react-native': { Platform: { OS: platform }, View: 'View' },
    '@maplibre/maplibre-react-native': { Marker: 'Marker' },
  };
  const fallback = createRequire(source);
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
      jsx: 'automatic',
    }).code,
  )((id: string) => (id in mocks ? mocks[id] : fallback(id)), module, module.exports);
  return (children: React.ReactNode): MarkerElement[] => {
    const root = module.exports.MapMarkerPool({ children } as any) as React.ReactElement;
    if (platform !== 'ios') return root as unknown as MarkerElement[];
    let result: MarkerElement[];
    let attempts = 0;
    do {
      changed = false;
      assert.ok(attempts++ < 3, 'derived slot state must converge');
      result = (root.type as React.FunctionComponent)(root.props as any) as MarkerElement[];
    } while (changed);
    return result;
  };
}

function marker(id: string, pressed: string[] = [], value = id): MarkerElement {
  return React.createElement(
    'Marker',
    {
      key: id,
      id,
      lngLat: [10.75, 59.91],
      onPress: () => pressed.push(value),
      style: { zIndex: value === 'selected' ? 3 : 1 },
    },
    React.createElement('View', {
      accessibilityLabel: value,
      accessibilityRole: 'button',
      onAccessibilityTap: () => pressed.push(value),
    }),
  ) as unknown as MarkerElement;
}

test('iOS keeps native marker mounts bounded over 1000 pans, zooms and city changes', () => {
  const render = pool();
  const mounted = new Map<string, { id?: string }>();
  // Model the native reuse queue retaining annotations after they go offscreen.
  const retained = new Set<object>();
  let created = 0;
  let largestVisible = 0;
  for (let pan = 0; pan < 1000; pan++) {
    const count = pan % 9 === 0 ? 0 : 1 + (pan % 23);
    largestVisible = Math.max(largestVisible, count);
    for (const view of mounted.values()) retained.add(view);
    const output = render(Array.from({ length: count }, (_, i) => marker(`pan-${pan}-${i}`)));
    const keys = new Set<string>();
    for (const element of output) {
      const key = String(element.key);
      keys.add(key);
      const previous = mounted.get(key);
      if (previous) assert.equal(element.props.id, previous.id, 'MapLibre IDs are frozen');
      else {
        mounted.set(key, { id: element.props.id });
        created++;
      }
    }
    for (const key of mounted.keys()) if (!keys.has(key)) mounted.delete(key);
    assert.equal(created, largestVisible, 'pans must reuse existing native annotations');
    assert.ok(retained.size <= largestVisible, 'offscreen native queues cannot grow with time');
  }
  assert.equal(created, 23);
});

test('iOS retains surviving venue slots and replaces stale presses, content and selection', () => {
  const render = pool();
  const pressed: string[] = [];
  const before = render([marker('a', pressed), marker('b', pressed)]);
  const after = render([marker('b', pressed, 'selected'), marker('c', pressed)]);
  assert.equal(after[1].key, before[1].key, 'a surviving venue stays in its native slot');
  after[0].props.onPress?.({} as any);
  after[1].props.onPress?.({} as any);
  const child = after[1].props.children as React.ReactElement<any>;
  child.props.onAccessibilityTap();
  assert.deepEqual(pressed, ['c', 'selected', 'selected']);
  assert.equal(child.props.accessibilityLabel, 'selected');
  assert.deepEqual(after[1].props.style, [{ zIndex: 0 }, { zIndex: 3 }]);
  assert.equal(after[0].props.id, before[0].props.id);
});

test('reusing a location slot for an ordinary city resets the native stacking order', () => {
  const render = pool();
  const location = React.cloneElement(marker('location'), { style: { zIndex: 20 } });
  const city = React.cloneElement(marker('city'), { style: undefined });
  const before = render([location]);
  const after = render([city]);
  assert.equal(before[0].key, after[0].key);
  assert.deepEqual(after[0].props.style, [{ zIndex: 0 }, undefined]);
});

test('vacant iOS slots have no visible content, touch handlers or accessibility targets', () => {
  const render = pool();
  render([marker('a'), marker('b')]);
  const empty = render([]);
  assert.equal(empty.length, 2, 'vacancies stay mounted for reuse');
  for (const element of empty) {
    assert.deepEqual(element.props.lngLat, [-180, -85]);
    assert.equal(element.props.onPress, undefined);
    const child = element.props.children as React.ReactElement<any>;
    assert.deepEqual(child.props.style, { width: 0, height: 0 });
    assert.equal(child.props.pointerEvents, 'none');
    assert.equal(child.props.accessible, false);
    assert.equal(child.props.accessibilityElementsHidden, true);
    assert.equal(child.props.onAccessibilityTap, undefined);
  }
  const restored = render([marker('new')]);
  assert.equal(restored[0].key, empty[0].key);
  assert.equal(restored.length, 2);
});

test('Android passes original markers through without parking or changing their IDs', () => {
  const input = [marker('a'), marker('b')];
  assert.equal(pool('android')(input), input);
});
