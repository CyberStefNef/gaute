import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function nodes(value: any): any[] {
  return Array.isArray(value)
    ? value.flatMap(nodes)
    : value?.props
      ? [value, ...nodes(value.props.children)]
      : [];
}

function header(width: number) {
  let blur: (() => void) | undefined;
  let dismissals = 0;
  const state = {
    query: '',
    searchFocused: false,
    filterCount: 0,
    setQuery: (value: string) => (state.query = value),
    setSearchFocused: (value: boolean) => (state.searchFocused = value),
    interactWithMap() {},
    dismissSelection() {},
    selectTab() {},
  };
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const mocks: Record<string, unknown> = {
    react: {
      memo: (value: unknown) => value,
      useCallback: (value: unknown) => value,
      useRef: () => ({ current: null }),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      View: 'View',
      ActivityIndicator: 'Spinner',
      Keyboard: { dismiss: () => dismissals++ },
      useWindowDimensions: () => ({ width, fontScale: 1 }),
    },
    'expo-router': { useFocusEffect: (effect: () => () => void) => (blur = effect()) },
    'zustand/react/shallow': { useShallow: (value: unknown) => value },
    '@/lib/browse-context': { useBrowse: (select: (value: unknown) => unknown) => select(state) },
    '@/lib/store': { useStore: () => '' },
    '@/lib/catalogue-provider': { useCatalogueStatus: () => ({ message: '' }) },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open() {}, prepare() {} }) },
    '@/lib/copy': { needsSyncNotice: () => false },
    './use-tour-target': { useTourTarget() {} },
  };
  const source = transformSync(readFileSync('src/components/browse-header.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module: any = { exports: {} };
  new Function('require', 'module', 'exports', source + '\nmodule.exports.Search = BrowseSearch;')(
    (name: string) => {
      if (name in mocks) return mocks[name];
      if (name.startsWith('lucide-')) return { default: 'Icon' };
      if (name.startsWith('./'))
        return Object.fromEntries(
          [
            'AppHeader',
            'AccountButton',
            'SocialGhost',
            'Text',
            'Button',
            'Input',
            'InboxButton',
          ].map((key) => [key, key]),
        );
      throw Error(name);
    },
    module,
    module.exports,
  );
  return {
    state,
    search: () => nodes(module.exports.Search()),
    toolbar: () => nodes(module.exports.BrowseHeader({ tab: 'list' })),
    leave: () => blur?.(),
    dismissals: () => dismissals,
  };
}

test('narrow phones open search into a focused field instead of a clipped input', () => {
  const h = header(320);
  const start = h.search();
  assert.ok(!start.some((node) => node.type === 'Input'));
  start.find((node) => node.props.accessibilityLabel === 'Search bars')!.props.onPress();
  assert.equal(h.search().find((node) => node.type === 'Input')?.props.autoFocus, true);
});

test('clearing a search keeps the field open and Close preserves the query', () => {
  const h = header(320);
  h.state.searchFocused = true;
  h.state.query = 'Oslo';
  const input = h.search().find((node) => node.type === 'Input')!;
  input.props.onBlur?.();
  h.search()
    .find((node) => node.props.accessibilityLabel === 'Clear search')!
    .props.onPress();
  assert.equal(h.state.query, '');
  assert.equal(h.state.searchFocused, true);
  h.state.query = 'Pils';
  const toolbar = h.toolbar();
  const action = toolbar.find((node) => node.type === 'AppHeader')!.props.action;
  assert.equal(action.props.accessibilityLabel, 'Close search');
  action.props.onPress();
  assert.equal(h.state.query, 'Pils');
  assert.equal(h.state.searchFocused, false);
  assert.equal(h.dismissals(), 1);
});

test('leaving the browse screen exits search editing without dropping its filter', () => {
  const h = header(390);
  h.state.searchFocused = true;
  h.state.query = 'Oslo';
  h.toolbar();
  h.leave();
  assert.equal(h.state.searchFocused, false);
  assert.equal(h.state.query, 'Oslo');
});
