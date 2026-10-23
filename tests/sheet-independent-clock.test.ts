import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as interactions from '../src/lib/gaute-interactions';

test('a routed sheet becomes visible with no avatar mount, bitmap, capture or data result', () => {
  const ui: (() => void)[] = [];
  const effects: (() => void | (() => void))[] = [];
  const optional: (() => void)[] = [];
  const rn: (() => void)[] = [];
  let complete!: (finished: boolean) => void;
  let finished = 0;
  const timings: { target: number; duration: number }[] = [];
  const progress = {
    value: 0,
    set(value: number) {
      this.value = value;
    },
  };
  const jsx = (type: unknown, props: any) => ({ type, props });
  const mocks: Record<string, unknown> = {
    react: {
      useCallback: (fn: unknown) => fn,
      useRef: (current: unknown) => ({ current }),
      useLayoutEffect: (effect: () => void) => effects.push(effect),
      useEffect: (effect: () => void) => optional.push(effect),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', useWindowDimensions: () => ({ height: 844 }) },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: 'AnimatedView' },
      useSharedValue: () => progress,
      useAnimatedStyle: (read: () => unknown) => ({ read }),
      Easing: { linear: 'linear' },
      cancelAnimation() {},
      withTiming: (target: number, config: { duration: number }, callback: typeof complete) => {
        complete = callback;
        timings.push({ target, duration: config.duration });
        return target;
      },
    },
    'react-native-worklets': {
      scheduleOnUI: (fn: () => void) => ui.push(fn),
      scheduleOnRN: (fn: () => void) => rn.push(fn),
    },
    'react-native-gesture-handler': { GestureHandlerRootView: 'Root' },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeArea' },
    'lucide-react-native/icons/x': {},
    '@/lib/gaute-context': {
      useGaute: () => ({
        getSnapshot: () => ({ interaction: { kind: 'filters', id: 9 } }),
        finishInteraction: () => finished++,
        stageNavigation: () => () => {},
      }),
    },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/gaute-interactions': interactions,
    './gaute-companion': {
      GauteCompanion: () => {
        throw Error('Avatar must never be mounted by this test');
      },
    },
    './ui/button': {},
    './ui/text': {},
  };
  const module = { exports: {} as { RisingSheet: (props: object) => any } };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/components/rising-sheet.tsx', 'utf8'), {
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
  const child = Symbol('Usable sheet content');
  const tree = module.exports.RisingSheet({ layer: 'filters', children: child });
  const sheet = tree.props.children.props.children[0];
  assert.equal(sheet.props.children, child);
  const style = sheet.props.style[1];
  assert.equal(style.read().transform[0].translateY, 844);
  const cleanups = effects.map((effect) => effect());
  while (ui.length) ui.shift()!();
  assert.deepEqual(timings, [{ target: 1, duration: interactions.GAUTE_SHEET_DURATION }]);
  assert.equal(
    style.read().transform[0].translateY,
    0,
    'The sheet clock runs without any optional avatar effects',
  );
  assert.equal(optional.length, 1, 'The passenger is a separate effect');
  complete(true);
  for (const cleanup of cleanups) cleanup?.();
  for (const callback of rn) callback();
  assert.equal(
    finished,
    0,
    'A queued completion from an unmounted sheet cannot finish a new handoff',
  );
});
