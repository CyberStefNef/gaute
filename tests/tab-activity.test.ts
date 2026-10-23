import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import * as React from 'react';

function layout(platform = 'android') {
  let selected: string | undefined;
  const source = new URL('../src/components/tab-activity.tsx', import.meta.url);
  const module = { exports: {} as any };
  const require = createRequire(source);
  const mocks: Record<string, unknown> = {
    react: { ...React, useContext: () => selected },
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
      selected = provider.props.value;
    },
    screen(key: string, parentFocused = true) {
      const element = module.exports.tabScreenLayout({
        route: { key },
        navigation: { isFocused: () => parentFocused },
        children: child,
      });
      return element.type(element.props);
    },
  };
}

test('only the selected native tab keeps effects active, including beneath transparent sheets', () => {
  for (const platform of ['android', 'ios']) {
    const tabs = layout(platform);
    tabs.select(0);
    assert.equal(tabs.screen('explore').props.mode, 'visible');
    assert.equal(tabs.screen('prices').props.mode, 'hidden');
    assert.equal(tabs.screen('tonight').props.mode, 'hidden');
    assert.equal(tabs.screen('explore', false).props.mode, 'visible');
    assert.equal(tabs.screen('prices', false).props.mode, 'hidden');
    tabs.select(1);
    assert.equal(tabs.screen('explore').props.mode, 'hidden');
    const prices = tabs.screen('prices', false);
    assert.equal(prices.type, React.Activity);
    assert.equal(prices.props.mode, 'visible');
    assert.equal(prices.props.children.props.children, tabs.child);
  }
});

test('web tabs retain their effect-owned MapLibre canvas', () => {
  const tabs = layout('web');
  tabs.select(1);
  assert.equal(tabs.screen('explore', false), tabs.child);
  assert.equal(tabs.screen('prices', false), tabs.child);
});
