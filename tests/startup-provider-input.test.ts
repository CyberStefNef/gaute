import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as currencies from '../src/lib/currency';
import * as language from '../src/lib/i18n';
import { THEME } from '../src/lib/theme';

function mount(file: string, name: string) {
  const hooks: any[] = [];
  const effects: (() => void | (() => void))[] = [];
  const reads = new Map<string, (value: unknown) => void>();
  const writes: [string, unknown][] = [];
  const themes: string[] = [];
  let index = 0;
  const react = {
    createContext: () => ({ Provider: 'Provider' }),
    useState: (initial: any) => {
      const i = index++;
      hooks[i] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [
        hooks[i].value,
        (value: any) => {
          hooks[i].value = typeof value === 'function' ? value(hooks[i].value) : value;
        },
      ];
    },
    useRef: (current: unknown) => {
      const i = index++;
      return (hooks[i] ??= { current });
    },
    useMemo: (make: () => unknown) => make(),
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => void | (() => void)) => effects.push(fn),
  };
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const mocks: Record<string, unknown> = {
    './web-preference': {
      webPreference: (_key: string, _parse: unknown, fallback: unknown) => fallback,
    },
    './private-local-edits': { privateLocalEdit: (work: () => void) => work() },
    './regional-format': { regionalLocale: () => 'en-GB' },
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      Platform: { OS: 'ios' },
      View: 'View',
      AppState: { addEventListener: () => ({ remove() {} }) },
    },
    'expo-localization': { useLocales: () => [{ regionCode: 'NO', currencyCode: 'NOK' }] },
    'expo-system-ui': { setBackgroundColorAsync: async () => {} },
    uniwind: {
      useUniwind: () => ({ theme: 'dark' }),
      Uniwind: { setTheme: (theme: string) => themes.push(theme) },
    },
    './theme': { THEME },
    './i18n': language,
    './currency': currencies,
    './language': { useTranslation: () => ({ number: String }) },
    './storage': {
      readState: (key: string) => new Promise((resolve) => reads.set(key, resolve)),
      writeState: async (key: string, value: unknown) => {
        writes.push([key, value]);
      },
    },
  };
  const module = { exports: {} as Record<string, (props: object) => any> };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/lib/' + file, 'utf8'), {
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
  const child = Symbol('Interactive app');
  function render() {
    index = 0;
    effects.length = 0;
    return module.exports[name]({ children: child });
  }
  let tree = render();
  for (const effect of effects.splice(0)) effect();
  return {
    child,
    tree,
    reads,
    writes,
    themes,
    render,
    value: () => tree.props.value,
    update() {
      tree = render();
      return tree;
    },
  };
}
for (const [file, name] of [
  ['appearance.tsx', 'AppearanceProvider'],
  ['language.tsx', 'LanguageProvider'],
  ['currency-context.tsx', 'CurrencyProvider'],
  ['profile.tsx', 'ProfileProvider'],
]) {
  test(`${name} renders the app while all its saved preferences are still pending`, () => {
    const app = mount(file, name);
    const children =
      file === 'appearance.tsx' ? app.tree.props.children.props.children : app.tree.props.children;
    assert.equal(children, app.child);
    assert.ok(app.reads.size > 0);
  });
}
test('late appearance and profile reads cannot overwrite newer user choices', async () => {
  const appearance = mount('appearance.tsx', 'AppearanceProvider');
  appearance.value().setPreference('light');
  appearance.reads.get('appearance')!('dark');
  await new Promise<void>((resolve) => setImmediate(resolve));
  appearance.update();
  assert.equal(appearance.value().preference, 'light');
  const profile = mount('profile.tsx', 'ProfileProvider');
  await profile.value().saveName('New name');
  profile.reads.get('profile')!({ version: 1, displayName: 'Old name' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  profile.update();
  assert.equal(profile.value().profile.displayName, 'New name');
});
