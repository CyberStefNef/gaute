import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { TAB_PATHS, tabForPath } from '../src/lib/navigation';

function mount(platform = 'android') {
  const calls: unknown[] = [];
  let prevented = false;
  const jsx = (type: unknown, props: any) => ({ type, props });
  const mocks: Record<string, unknown> = {
    react: {},
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', Platform: { OS: platform } },
    '@/lib/navigation': { TAB_PATHS, tabForPath },
    '@/lib/use-app-navigation': {
      useAppNavigation: () => ({
        selectTab: (tab: string, navigate: () => void) => {
          calls.push(['select', tab]);
          navigate();
        },
      }),
    },
  };
  const module = { exports: {} as { AppTabBar: (props: any) => any } };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/components/app-tab-bar.tsx', 'utf8'), {
      loader: 'tsx',
      jsx: 'automatic',
      format: 'cjs',
    }).code,
  )((id: string) => mocks[id] ?? {}, module, module.exports);
  const tree = module.exports.AppTabBar({
    state: {
      index: 0,
      routes: ['explore', 'prices', 'tonight'].map((name) => ({ name, key: name + '-retained' })),
    },
    emitter: {
      emit: (event: unknown) => {
        calls.push(event);
        return { defaultPrevented: prevented };
      },
    },
    navigateToTab: (key: string) => calls.push(['navigate', key]),
    insets: { left: 0, right: 0, bottom: 0 },
  });
  return {
    buttons: tree.props.children[1],
    calls,
    prevent: () => {
      prevented = true;
    },
  };
}

test('standard tabs dispatch their route key through the SDK and preserve selected-tab press events', () => {
  const { buttons, calls } = mount();
  buttons[1].props.onPress();
  assert.deepEqual(calls.slice(-2), [
    ['select', 'list'],
    ['navigate', 'prices-retained'],
  ]);
  calls.length = 0;
  buttons[0].props.onPress();
  assert.deepEqual(calls, [
    { type: 'tabPress', target: 'explore-retained', canPreventDefault: true },
  ]);
});

test('prevented tab presses do not navigate or start mascot effects', () => {
  const { buttons, calls, prevent } = mount();
  prevent();
  buttons[2].props.onPress();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    type: 'tabPress',
    target: 'tonight-retained',
    canPreventDefault: true,
  });
});

test('web tabs retain real hrefs and let the browser handle modified clicks', () => {
  const { buttons, calls } = mount('web');
  assert.equal(buttons[1].props.href, '/prices');
  buttons[1].props.onPress({
    ctrlKey: true,
    preventDefault() {
      throw Error('Modified links must retain browser behavior');
    },
  });
  assert.deepEqual(calls, []);
  let prevented = false;
  buttons[1].props.onPress({
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.deepEqual(calls.slice(-2), [
    ['select', 'list'],
    ['navigate', 'prices-retained'],
  ]);
});
