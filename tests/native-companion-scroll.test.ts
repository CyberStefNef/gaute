import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { rebaseScrollSurfaces, type createScrollHandlers } from '@gaute/companion-engine';

test('Android scroll geometry cannot be rewound by delayed JavaScript scroll events', () => {
  const value = <T>(initial: T) => {
    let current = initial;
    return {
      get: () => current,
      set: (next: T) => (current = next),
      get value() {
        return current;
      },
    };
  };
  const offset = value(0);
  let offsetCreated = false;
  let nativeOffset = 4200;
  const content = {};
  const scrollRef = {
    current: { getScrollResponder: () => ({ getInnerViewRef: () => content }) },
    observe: (read: () => unknown) => {
      read();
      return () => {};
    },
  };
  let measuredContent: unknown;
  const sourceUrl = new URL('../packages/companion-engine/src/react-native.tsx', import.meta.url);
  const code = transformSync(readFileSync(sourceUrl, 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
  }).code;
  const mocks: Record<string, unknown> = {
    react: {
      createContext: () => ({}),
      useEffect: (read: () => unknown) => read(),
      useCallback: (read: unknown) => read,
      useMemo: (read: () => unknown) => read(),
    },
    'react-native': { Platform: { OS: 'android' } },
    'react-native-gesture-handler': {},
    'react-native-worklets': {},
    'react-native-reanimated': {
      // The first zero-initialised value is the surface geometry offset.
      useSharedValue: (initial: unknown) =>
        initial === 0 && !offsetCreated ? ((offsetCreated = true), offset) : value(initial),
      useAnimatedReaction: () => {},
      useAnimatedScrollHandler: () => () => {},
      useAnimatedRef: () => {
        const ref = Object.assign(
          (node: unknown) => {
            ref.current = node;
          },
          { current: null as unknown },
        );
        return ref;
      },
      measure: (ref: typeof scrollRef) => {
        if (ref === scrollRef) return { pageY: 120 };
        measuredContent = ref.current;
        return { pageY: 120 - nativeOffset };
      },
    },
    './measure': {},
  };
  const fallback = createRequire(sourceUrl);
  type ScrollControls = ReturnType<typeof createScrollHandlers> & {
    offset: typeof offset;
    activity: { get(): { owner: string } };
    readOffset(): number;
  };
  const module = {
    exports: {} as { useCompanionScroll(owner: string, ref: unknown): ScrollControls },
  };
  new Function('require', 'module', 'exports', code)(
    (id: string) => (id in mocks ? mocks[id] : fallback(id)),
    module,
    module.exports,
  );
  const scroll = module.exports.useCompanionScroll('list', scrollRef);
  assert.equal(scroll.readOffset(), 4200);
  assert.equal(measuredContent, content);
  scroll.begin();
  // The native view has already moved while JS is still processing older events.
  const measured = {
    id: 'card',
    rect: { left: 20, right: 370, top: 500, bottom: 700 },
    scroll: { offset, baseline: 4200 },
  };
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 2800 } } });
  assert.equal(scroll.offset.get(), 4200);
  assert.deepEqual(rebaseScrollSurfaces([measured])[0].rect, measured.rect);
  nativeOffset = 5100;
  assert.equal(scroll.readOffset(), 5100);
  scroll.recordOffset(4200);
  assert.equal(scroll.offset.get(), 5100);
  assert.equal(scroll.activity.get().owner, 'list');
});
