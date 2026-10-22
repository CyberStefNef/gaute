import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { PLAY_TESTING_URL } from '../src/lib/native-release';

test('the native upgrade action opens only the Play testing programme', async () => {
  const urls: string[] = [];
  const jsx = (type: any, props: any) => ({ type, props });
  const mocks: Record<string, unknown> = {
    react: { useState: () => [false, () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    'expo-linking': { openURL: async (url: string) => urls.push(url) },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    '@/lib/native-release': { PLAY_TESTING_URL },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
  };
  const module = { exports: {} as { AndroidUpgradeActions: () => any } };
  vm.runInNewContext(
    transformSync(readFileSync('src/components/android-upgrade-actions.tsx', 'utf8'), {
      loader: 'tsx',
      jsx: 'automatic',
      format: 'cjs',
    }).code,
    {
      module,
      exports: module.exports,
      require: (name: string) => {
        assert.ok(name in mocks, 'Unexpected import: ' + name);
        return mocks[name];
      },
    },
  );
  const buttons = (node: any): any[] =>
    !node
      ? []
      : Array.isArray(node)
        ? node.flatMap(buttons)
        : node.type === 'Button'
          ? [node]
          : buttons(node.props?.children);
  const actions = buttons(module.exports.AndroidUpgradeActions());
  assert.equal(actions.length, 1);
  actions[0].props.onPress();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(urls, [PLAY_TESTING_URL]);
});
