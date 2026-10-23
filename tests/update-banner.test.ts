import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

// Run the actual banner hooks across Expo state changes without loading native modules.
function banner() {
  const slots: any[] = [];
  let slot = 0;
  let effects: (() => void)[] = [];
  let complete!: (result: string) => void;
  let calls = 0;
  let mounted = true;
  let writesAfterUnmount = 0;
  const updates = {
    isEnabled: true,
    isChecking: false,
    isDownloading: false,
    isUpdatePending: false,
  };
  const react = {
    useState(initial: unknown) {
      const index = slot++;
      slots[index] ??= initial;
      return [
        slots[index],
        (value: unknown) => {
          if (!mounted) writesAfterUnmount++;
          slots[index] = value;
        },
      ];
    },
    useRef(initial: unknown) {
      return (slots[slot++] ??= { current: initial });
    },
    useEffect(effect: () => (() => void) | undefined, dependencies: unknown[]) {
      const index = slot++;
      const previous = slots[index];
      if (previous && dependencies.every((value, i) => Object.is(value, previous.dependencies[i])))
        return;
      effects.push(() => {
        previous?.cleanup?.();
        slots[index] = { dependencies, cleanup: effect() };
      });
    },
  };
  const jsx = (type: any, props: any) =>
    typeof type === 'function' ? type(props) : { type, props };
  const mocks: Record<string, unknown> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      View: 'View',
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    },
    'expo-updates': { ...updates, useUpdates: () => updates },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
    '@/lib/store': { useStore: () => ({ prepareForRestart() {} }) },
    '@/lib/app-updates': {
      checkAppUpdate: () => {
        calls++;
        return new Promise((resolve) => {
          complete = resolve;
        });
      },
    },
    '@/lib/update-controller': {},
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
    './android-upgrade-actions': { AndroidUpgradeActions: 'Native upgrade actions' },
  };
  const module = { exports: {} as { UpdateBanner: () => unknown } };
  const code = transformSync(readFileSync('src/components/update-banner.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    __DEV__: false,
    require: (name: string) => {
      assert.ok(name in mocks, 'Unexpected import: ' + name);
      return mocks[name];
    },
  });
  return {
    updates,
    render() {
      slot = 0;
      effects = [];
      const result = module.exports.UpdateBanner();
      for (const effect of effects) effect();
      return result;
    },
    async complete() {
      complete('native');
      await new Promise(setImmediate);
    },
    unmount() {
      mounted = false;
      for (const value of slots) value?.cleanup?.();
    },
    calls: () => calls,
    writesAfterUnmount: () => writesAfterUnmount,
  };
}

test('Expo checking state changes do not discard an in-flight native upgrade result', async () => {
  const view = banner();
  assert.equal(view.render(), null);
  view.updates.isChecking = true;
  view.render();
  view.updates.isChecking = false;
  view.render();
  await view.complete();
  assert.match(JSON.stringify(view.render()), /Android app update available/);
  assert.equal(view.calls(), 1, 'Rerenders share the in-flight check');
  view.unmount();
});

test('an update check finishing after unmount does not update banner state', async () => {
  const view = banner();
  view.render();
  view.unmount();
  await view.complete();
  assert.equal(view.writesAfterUnmount(), 0);
});
