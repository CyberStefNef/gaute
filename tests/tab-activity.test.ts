import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import * as React from 'react';

function layout(platform = 'android') {
  const values = new Map<unknown, unknown>();
  let selectedContext: unknown;
  const source = new URL('../src/components/tab-activity.tsx', import.meta.url);
  const module = { exports: {} as any };
  const require = createRequire(source);
  const mocks: Record<string, unknown> = {
    react: {
      ...React,
      createContext(value: unknown) {
        const context = React.createContext(value);
        selectedContext ??= context;
        values.set(context, value);
        return context;
      },
      useContext: (context: unknown) => values.get(context),
    },
    'react-native': { Platform: { OS: platform }, View: 'View' },
  };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
      jsx: 'automatic',
    }).code,
  )((id: string) => (id in mocks ? mocks[id] : require(id)), module, module.exports);
  const child = React.createElement('Map');
  return {
    child,
    select(index: number) {
      const provider = module.exports.tabActivityLayout({
        state: { index, routes: [{ key: 'explore' }, { key: 'prices' }, { key: 'tonight' }] },
        children: child,
      });
      values.set(selectedContext, provider.props.value);
    },
    screen(key: string, parentFocused = true) {
      const element = module.exports.tabScreenLayout({
        route: { key },
        navigation: { isFocused: () => parentFocused },
        children: child,
      });
      return element.type(element.props);
    },
    resource(key: string, parentFocused = true) {
      const screen = this.screen(key, parentFocused);
      values.set(screen.type, screen.props.value);
      return module.exports.TabActivity({ children: child });
    },
  };
}

test('only the selected native map resource keeps effects active, including beneath transparent sheets', () => {
  for (const platform of ['android', 'ios']) {
    const tabs = layout(platform);
    tabs.select(0);
    assert.equal(tabs.resource('explore').props.mode, 'visible');
    assert.equal(tabs.resource('prices').props.mode, 'hidden');
    assert.equal(tabs.resource('tonight').props.mode, 'hidden');
    assert.equal(tabs.resource('explore', false).props.mode, 'visible');
    assert.equal(tabs.resource('prices', false).props.mode, 'hidden');
    tabs.select(1);
    assert.equal(tabs.resource('explore').props.mode, 'hidden');
    const prices = tabs.resource('prices', false);
    assert.equal(prices.type, React.Activity);
    assert.equal(prices.props.mode, 'visible');
    assert.equal(prices.props.children.props.children, tabs.child);
  }
});

test('web tabs retain their effect-owned MapLibre canvas', () => {
  const tabs = layout('web');
  tabs.select(1);
  assert.equal(tabs.resource('explore', false), tabs.child);
  assert.equal(tabs.resource('prices', false), tabs.child);
});

test('whole tab screens keep their list lifecycle when sibling tabs are selected', () => {
  for (const platform of ['android', 'ios']) {
    const tabs = layout(platform);
    for (const index of [0, 1, 2, 0]) {
      tabs.select(index);
      for (const key of ['explore', 'prices', 'tonight']) {
        const screen = tabs.screen(key, false);
        assert.notEqual(screen.type, React.Activity);
        assert.equal(screen.props.children, tabs.child);
      }
    }
  }
});
