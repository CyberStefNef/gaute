import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';
import { applicationRoute, sheetForPath, tabForPath } from '../src/lib/navigation';

// Exercise the installed SDK's stack reducer, without loading its native UI barrel.
const stackSource = new URL(
  '../node_modules/expo-router/build/layouts/stack-router.js',
  import.meta.url,
);
const sdkRequire = createRequire(stackSource);
const nativeRouter = {
  ...sdkRequire('../react-navigation/routers/types'),
  ...sdkRequire('../react-navigation/routers/extendRouter'),
  ...sdkRequire('../react-navigation/routers/StackRouter'),
};
const sdk = { exports: {} as { StackRouter: (options: object) => any } };
new Function('require', 'module', 'exports', readFileSync(stackSource, 'utf8'))(
  (id: string) => (id === '../react-navigation/native' ? nativeRouter : sdkRequire(id)),
  sdk,
  sdk.exports,
);

function navigation() {
  const options = {
    routeNames: ['(tabs)', 'index', 'account', 'filters', 'venue/[id]'],
    routeParamList: {},
    routeGetIdList: { '(tabs)': () => '(tabs)' },
  };
  const router = sdk.exports.StackRouter({ initialRouteName: '(tabs)' });
  let state = {
    ...sdkRequire('../react-navigation/core/createInitialState').createInitialState({
      ...options,
      initialRouteName: '(tabs)',
      parentChain: '0',
    }),
    type: 'stack',
  };
  const retainedTabs = { prices: { scroll: 420 }, tonight: { section: 'plan' } };
  state.routes[0].state = retainedTabs;
  const tabKey = state.routes[0].key;
  const calls: string[] = [];
  const gaute = {
    stageNavigation: (path: string) => () =>
      calls.push(
        tabForPath(path)
          ? 'flight:' + tabForPath(path)
          : 'interaction:' + (sheetForPath(path) ?? 'account'),
      ),
  };
  const dispatch = (type: string, href: string | { pathname: string; params?: object }) => {
    const path = typeof href === 'string' ? href.split('?')[0] : href.pathname;
    const result = router.getStateForAction(
      state,
      {
        type,
        payload: {
          name: tabForPath(path) ? '(tabs)' : path.slice(1),
          params: typeof href === 'string' ? undefined : href.params,
        },
      },
      options,
    );
    assert.ok(result.state, `${type} must be handled`);
    state = result.state;
  };
  const mockRouter = Object.fromEntries(
    [
      ['push', 'PUSH'],
      ['navigate', 'NAVIGATE'],
      ['replace', 'REPLACE'],
      ['dismissTo', 'POP_TO'],
    ].map(([method, type]) => [
      method,
      (href: string) => {
        calls.push(method);
        dispatch(type, href);
      },
    ]),
  );
  // Expo wraps the application stack in this route, unlike the router under test.
  const rootNavigation = {
    getRootState: () => ({ index: 0, routes: [{ key: '__root:0', name: '__root', state }] }),
  };
  const source = new URL('../src/lib/use-app-navigation.ts', import.meta.url);
  const module = { exports: {} as { useAppNavigation: () => any } };
  const mocks: Record<string, unknown> = {
    react: {
      createContext: () => ({}),
      useContext: () => false,
      useCallback: (callback: unknown) => callback,
      useMemo: (factory: () => unknown) => factory(),
    },
    'expo-router': {
      router: mockRouter,
      useNavigationContainerRef: () => rootNavigation,
    },
    './gaute-context': { useGaute: () => gaute },
    './navigation': { applicationRoute, tabForPath, sheetForPath },
  };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), {
      loader: 'ts',
      format: 'cjs',
      sourcefile: fileURLToPath(source),
    }).code,
  )((id: string) => mocks[id], module, module.exports);
  return {
    calls,
    tabKey,
    retainedTabs,
    handle: () => module.exports.useAppNavigation(),
    state: () => state,
    router: mockRouter,
    dispatch,
    at(_path: string) {
      return module.exports.useAppNavigation();
    },
  };
}

test('repeated account-to-tab returns release stack screens and retain the original tab tree', () => {
  const nav = navigation();
  for (let i = 0; i < 100; i++) {
    nav.at('/explore').open('/account');
    assert.equal(nav.state().routes.length, 2);
    nav.at('/account').open({ pathname: '/tonight', params: { section: 'people' } }, 'navigate');
    assert.equal(nav.state().routes.length, 1);
    assert.equal(nav.state().routes[0].key, nav.tabKey);
    assert.equal(nav.state().routes[0].state, nav.retainedTabs);
    assert.deepEqual(nav.state().routes[0].params, { section: 'people' });
    assert.deepEqual(nav.calls.slice(-2), ['dismissTo', 'flight:tonight']);
  }
});

test('a retained navigation handler reads the live stack without a pathname subscription', () => {
  const nav = navigation();
  const handle = nav.handle();
  for (let i = 0; i < 10; i++) {
    handle.open('/account');
    handle.open('/prices');
    assert.deepEqual(nav.calls.slice(-2), ['dismissTo', 'flight:list']);
    assert.equal(nav.state().routes.length, 1);
    assert.equal(nav.state().routes[0].key, nav.tabKey);
    handle.open('/explore');
    assert.deepEqual(nav.calls.slice(-2), ['navigate', 'flight:map']);
  }
});

test('tab selection uses navigate inside tabs and dismisses stack screens for all return modes', () => {
  const nav = navigation();
  for (const mode of ['push', 'navigate', 'replace'] as const) {
    nav.at('/prices').open('/explore', mode);
    assert.deepEqual(nav.calls.slice(-2), ['navigate', 'flight:map']);
    assert.equal(nav.state().routes.length, 1);
    nav.at('/explore').open('/venue/[id]');
    nav.at('/venue/example').open('/prices', mode);
    assert.deepEqual(nav.calls.slice(-2), ['dismissTo', 'flight:list']);
    assert.equal(nav.state().routes.length, 1);
    assert.equal(nav.state().routes[0].key, nav.tabKey);
  }
  nav.at('/explore').open('/filters');
  assert.deepEqual(nav.calls.slice(-2), ['push', 'interaction:filters']);
  assert.equal(nav.state().routes[1].name, 'filters');
});

test('the installed SDK demonstrates why navigate alone is insufficient for a tab return', () => {
  const nav = navigation();
  nav.dispatch('PUSH', '/account');
  nav.dispatch('NAVIGATE', '/tonight');
  // Even a singular tab route moves to the top and leaves Account underneath.
  assert.deepEqual(
    nav.state().routes.map((route: { name: string }) => route.name),
    ['account', '(tabs)'],
  );
});

test('the home redirect reuses the anchored tab navigator on a cold launch', () => {
  const nav = navigation();
  nav.dispatch('PUSH', '/index');
  const module = { exports: {} as { default: () => unknown } };
  const mocks: Record<string, unknown> = {
    react: { useCallback: (callback: unknown) => callback },
    'expo-router': {
      router: nav.router,
      useFocusEffect: (callback: () => unknown) => callback(),
    },
  };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/app/index.tsx', 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
    }).code,
  )((id: string) => mocks[id], module, module.exports);
  module.exports.default();
  assert.equal(nav.state().routes.length, 1);
  assert.equal(nav.state().routes[0].key, nav.tabKey);
  assert.equal(nav.state().routes[0].state, nav.retainedTabs);
  assert.equal(nav.calls.at(-1), 'dismissTo');

  const old = navigation();
  old.dispatch('PUSH', '/index');
  old.dispatch('REPLACE', '/explore');
  assert.equal(old.state().routes.length, 2, 'replace duplicates the anchored navigator');
});
