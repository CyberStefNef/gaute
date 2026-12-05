import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import * as interactions from '../src/lib/gaute-interactions';
import * as presenceHelpers from '../src/lib/gaute-presence';
import * as navigation from '../src/lib/navigation';

function companion(
  state: { flight?: presenceHelpers.GauteFlight; interaction?: presenceHelpers.GauteInteraction },
  layer = 'app',
) {
  let ui = false;
  const queue: (() => void)[] = [],
    effects: (() => void | (() => void))[] = [];
  const cleanup: (() => void)[] = [],
    values: ReturnType<typeof shared>[] = [];
  const timings: { target: number; duration: number }[] = [];
  let capture: presenceHelpers.GautePageCapture | undefined;
  function shared(initial: any) {
    let current = initial;
    const read = () => {
      assert.equal(ui, true, 'Navigation must not synchronously read UI state from JavaScript');
      return current;
    };
    return {
      get: read,
      get value() {
        return read();
      },
      peek: () => current,
      set: (next: any) => {
        const write = () => {
          if (!next?.timing) current = next;
        };
        if (ui) write();
        else queue.push(write);
      },
    };
  }
  const snapshot = { tab: 'tonight', paused: false, speaking: false, pageRevision: 0, ...state };
  const presence = {
    getSnapshot: () => snapshot,
    behavior: { getSnapshot: () => ({ phase: 'navigating', token: 1 }), configure: () => {} },
    companionLayer: () => layer,
    mapVisible: () => false,
    tabs: new Map(),
    world: { subscribe: () => () => {}, getScroll: () => undefined },
    setRoute: () => {},
    attachPage: (read: presenceHelpers.GautePageCapture) => {
      capture = read;
      return () => {
        capture = undefined;
      };
    },
  };
  const noopSubscription = () => ({ remove: () => {} });
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const source = new URL('../src/components/gaute-companion.tsx', import.meta.url);
  const mocks: Record<string, unknown> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react: {
      useState: (initial: any) => [typeof initial === 'function' ? initial() : initial, () => {}],
      useRef: (current: unknown) => ({ current }),
      useCallback: (callback: unknown) => callback,
      useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
      useEffect: (effect: (typeof effects)[number]) => effects.push(effect),
      useLayoutEffect: (effect: (typeof effects)[number]) => effects.push(effect),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      Platform: { OS: 'ios' },
      View: 'View',
      Pressable: 'Pressable',
      useWindowDimensions: () => ({ width: 390, height: 844 }),
      AccessibilityInfo: {
        addEventListener: noopSubscription,
        isReduceMotionEnabled: async () => false,
      },
      AppState: { currentState: 'active', addEventListener: noopSubscription },
      Keyboard: { addListener: noopSubscription },
    },
    'expo-router': { usePathname: () => '/tonight' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) },
    'react-native-screens': { FullWindowOverlay: 'Overlay' },
    'react-native-reanimated': {
      default: { View: 'AnimatedView' },
      useSharedValue: (initial: unknown) => {
        const value = shared(initial);
        values.push(value);
        return value;
      },
      useAnimatedStyle: () => ({}),
      useAnimatedReaction: () => {},
      cancelAnimation: () => assert.equal(ui, true),
      Easing: { linear: 'linear' },
      withTiming: (target: number, { duration }: { duration: number }) => {
        assert.equal(ui, true);
        timings.push({ target, duration });
        return { timing: true };
      },
    },
    'react-native-worklets': { scheduleOnUI: (work: () => void) => queue.push(work) },
    'react-native-gesture-handler': { GestureDetector: 'GestureDetector' },
    'lucide-react-native/icons/circle-user-round': {},
    '@/lib/gaute-interactions': interactions,
    '@/lib/gaute-context': { useGaute: () => presence },
    '@/lib/gaute-presence': presenceHelpers,
    '@/lib/store': { useStore: () => ({ plan: [], ready: true }) },
    '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/web-attributes': { webAttributes: () => ({}) },
    '@/lib/navigation': navigation,
    '@/lib/gaute-roaming': { gauteCoversContent: () => false },
    './gaute-map-avatar': {},
    './gaute-animated-sprite': {},
    './ui/text': {},
    './use-gaute-roaming': {
      useGauteRoaming: () => ({
        bounds: { left: 24, right: 366, top: 95, bottom: 730 },
        lift: shared(0),
        scrollShift: shared(0),
      }),
    },
  };
  const module = { exports: {} as { GauteCompanion(props: any): unknown } };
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
  const tree = module.exports.GauteCompanion({ layer });
  return {
    tree,
    values,
    timings,
    capture(id: number) {
      assert.ok(capture);
      ui = true;
      try {
        return capture(id);
      } finally {
        ui = false;
      }
    },
    runEffects() {
      for (const effect of effects) {
        const end = effect();
        if (end) cleanup.push(end);
      }
    },
    flushUI() {
      ui = true;
      try {
        while (queue.length) queue.shift()!();
      } finally {
        ui = false;
      }
    },
    cleanup() {
      cleanup.forEach((end) => end());
    },
  };
}

test('tab flights sample their current UI position without blocking JavaScript', () => {
  const view = companion({ flight: { id: 1, from: 'list', to: 'tonight' } });
  view.values[0].set(123);
  view.values[1].set(456);
  view.runEffects();
  view.flushUI();
  assert.equal(view.values[2].peek(), 123);
  assert.equal(view.values[3].peek(), 456);
  assert.deepEqual(view.timings, [{ target: 1, duration: 780 }]);
  view.cleanup();
  view.flushUI();
});

test('avatar hit targets are clipped above the tabs while its full visuals remain independent', () => {
  const view = companion({});
  const ancestors: any[] = [];
  let hitParents: any[] = [],
    visuals: any;
  function visit(node: any) {
    if (!node || typeof node !== 'object') return;
    if (node.props?.testID === 'gaute-app-companion') {
      hitParents = [...ancestors];
      assert.equal(node.props.children, undefined);
    }
    if (node.props?.pointerEvents === 'none' && Array.isArray(node.props.style)) visuals = node;
    ancestors.push(node);
    for (const child of [node.props?.children].flat()) visit(child);
    ancestors.pop();
  }
  visit(view.tree);
  assert.ok(
    hitParents.some(
      (node) => node.props.style?.overflow === 'hidden' && node.props.style.height === 758,
    ),
  );
  assert.ok(visuals, 'The visual actor is outside the clipped touch surface');
  assert.ok(!hitParents.includes(visuals));
});

test('account interaction setup samples its origin on UI and keeps the full animation', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const view = companion({ interaction: { id: 2, kind: 'account' } });
  view.values[0].set(101);
  view.values[1].set(402);
  view.runEffects();
  view.flushUI();
  assert.deepEqual(view.values[11].peek(), { x: 101, y: 402 });
  assert.deepEqual(view.values[13].peek(), { x: 48, y: 197 });
  assert.deepEqual(view.timings, [{ target: 1, duration: interactions.GAUTE_ACCOUNT_DURATION }]);
  view.cleanup();
  view.flushUI();
});

test('page origin is sampled once per handoff and shared by app and sheet presenters', () => {
  const view = companion({});
  view.values[0].set(123);
  view.values[1].set(456);
  view.runEffects();
  view.flushUI();
  assert.deepEqual(view.capture(10), { x: 123, y: 456 });
  // The app presenter has installed the destination before the sheet runs.
  view.values[0].set(210);
  view.values[1].set(310);
  view.flushUI();
  assert.deepEqual(view.capture(10), { x: 123, y: 456 });
  assert.deepEqual(view.capture(11), { x: 210, y: 310 });
  view.cleanup();
  view.flushUI();
});

test('tab and sheet transition setup evaluates the handed-off reader on UI', () => {
  for (const kind of ['tab', 'sheet'] as const) {
    let view: ReturnType<typeof companion>;
    const readOrigin = () => ({ x: view.values[0].get(), y: view.values[1].get() });
    view = companion(
      kind === 'tab'
        ? { flight: { id: 30, from: 'list', to: 'tonight', readOrigin } }
        : { interaction: { id: 31, kind: 'filters', readOrigin } },
    );
    view.values[0].set(125);
    view.values[1].set(435);
    view.runEffects();
    view.flushUI();
    assert.deepEqual(
      kind === 'tab'
        ? { x: view.values[2].peek(), y: view.values[3].peek() }
        : view.values[11].peek(),
      { x: 125, y: 435 },
    );
    view.cleanup();
    view.flushUI();
  }
});
