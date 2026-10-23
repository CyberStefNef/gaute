import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';

function shared<T>(initial: T) {
  let current = initial;
  return {
    get: () => current,
    set: (next: T) => {
      current = next;
    },
    get value() {
      return current;
    },
  };
}

test('native physics retains its UI callback across pose and data rerenders but refreshes changed inputs', () => {
  const slots: { value: any; deps?: unknown[] }[] = [];
  let cursor = 0;
  const memo = (factory: () => unknown, deps?: unknown[]) => {
    const index = cursor++;
    if (!slots[index] || !deps || deps.some((value, i) => value !== slots[index].deps?.[i]))
      slots[index] = { value: factory(), deps };
    return slots[index].value;
  };
  let snapshot = { owner: 'page', phase: 'ready', token: 1 };
  let frame: (info: { timeSincePreviousFrame: number }) => void;
  const pan: any = new Proxy({}, { get: () => () => pan });
  const source = new URL('../packages/companion-engine/src/react-native.tsx', import.meta.url);
  const mocks: Record<string, unknown> = {
    react: {
      createContext: () => ({}),
      useState: (initial: any) =>
        memo(() => [typeof initial === 'function' ? initial() : initial, () => {}], []),
      useRef: (initial: unknown) => memo(() => ({ current: initial }), []),
      useMemo: memo,
      useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
      useSyncExternalStore: () => snapshot,
      useEffect: () => {},
    },
    'react-native': { Platform: { OS: 'ios' } },
    'react-native-gesture-handler': { Gesture: { Pan: () => pan } },
    'react-native-worklets': {
      scheduleOnRN: (callback: (...args: any[]) => void, ...args: any[]) => callback(...args),
    },
    'react-native-reanimated': {
      useSharedValue: (initial: unknown) => memo(() => shared(initial), []),
      useDerivedValue: (read: () => unknown) => memo(() => shared(read()), []),
      useFrameCallback: (callback: typeof frame) => {
        frame = callback;
        return memo(() => ({ setActive: () => {} }), []);
      },
    },
    './measure': {},
  };
  const module = { exports: {} as { useCompanionMotion(props: any): unknown } };
  const fallback = createRequire(source);
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
    }).code,
  )((id: string) => (id in mocks ? mocks[id] : fallback(id)), module, module.exports);
  const x = shared(100),
    y = shared(200);
  const props = {
    x,
    y,
    bounds: { left: 0, right: 300, top: 0, bottom: 600 },
    enabled: true,
    interactive: true,
    readSurfaces: async () => [],
    revision: 0,
    behavior: {},
    owner: 'page',
  };
  const render = (next = props) => {
    cursor = 0;
    module.exports.useCompanionMotion(next);
    return frame!;
  };
  const initial = render();
  for (let i = 1; i <= 1000; i++) {
    snapshot = { ...snapshot, phase: i % 2 ? 'moving' : 'resting', token: i };
    assert.equal(render({ ...props, revision: i }), initial);
  }
  const resized = render({ ...props, bounds: { ...props.bounds, right: 80, bottom: 150 } });
  assert.notEqual(resized, initial, 'A changed viewport must update the UI closure');
  resized({ timeSincePreviousFrame: 16 });
  assert.equal(x.get(), 80);
  assert.equal(y.get(), 150);
  assert.notEqual(render({ ...props, owner: 'sheet' }), initial);
});

test('a cancelled native plan does not queue a pose read after its surface measurement returns', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const effects: (() => void | (() => void))[] = [];
  const queuedUI: (() => void)[] = [];
  const state = { owner: 'page', phase: 'ready', token: 1 };
  const pan: any = new Proxy({}, { get: () => () => pan });
  const source = new URL('../packages/companion-engine/src/react-native.tsx', import.meta.url);
  const mocks: Record<string, unknown> = {
    react: {
      createContext: () => ({}),
      useState: (initial: any) => [typeof initial === 'function' ? initial() : initial, () => {}],
      useRef: (initial: unknown) => ({ current: initial }),
      useMemo: (factory: () => unknown) => factory(),
      useCallback: (callback: unknown) => callback,
      useSyncExternalStore: () => state,
      useEffect: (effect: (typeof effects)[number]) => effects.push(effect),
    },
    'react-native': { Platform: { OS: 'ios' } },
    'react-native-gesture-handler': { Gesture: { Pan: () => pan } },
    'react-native-worklets': {
      scheduleOnUI: (work: () => void) => queuedUI.push(work),
    },
    'react-native-reanimated': {
      useSharedValue: shared,
      useDerivedValue: (read: () => unknown) => shared(read()),
      useFrameCallback: () => ({ setActive: () => {} }),
    },
    './measure': {},
  };
  const module = { exports: {} as { useCompanionMotion(props: any): unknown } };
  const fallback = createRequire(source);
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), { loader: 'tsx', format: 'cjs' }).code,
  )((id: string) => (id in mocks ? mocks[id] : fallback(id)), module, module.exports);
  let release!: () => void;
  let reads = 0;
  module.exports.useCompanionMotion({
    x: shared(100),
    y: shared(500),
    bounds: { left: 0, right: 300, top: 0, bottom: 600 },
    enabled: true,
    interactive: true,
    revision: 0,
    owner: 'page',
    behavior: { getSnapshot: () => state, owns: () => true, cancel: () => {} },
    readSurfaces: () => {
      reads++;
      return new Promise<[]>((resolve) => {
        release = () => resolve([]);
      });
    },
  });
  const cleanups = effects.map((effect) => effect());
  t.mock.timers.tick(40);
  assert.equal(reads, 1);
  for (const cleanup of cleanups) cleanup?.();
  queuedUI.length = 0;
  release();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(
    queuedUI.length,
    0,
    'A stale plan must stop before scheduling its next UI round trip',
  );
});
