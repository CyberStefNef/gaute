import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const walk = (v: any): any[] =>
  Array.isArray(v) ? v.flatMap(walk) : v?.props ? [v, ...walk(v.props.children)] : [];
test('twenty friends are searched in a bounded list without losing selections outside the search', () => {
  const state: any[] = [];
  let cursor = 0;
  const jsx = (type: any, props: any) => ({ type, props });
  const mocks: any = {
    react: {
      useState: (initial: any) => {
        const i = cursor++;
        if (!(i in state)) state[i] = initial;
        return [
          state[i],
          (v: any) => {
            state[i] = v;
          },
        ];
      },
      useMemo: (fn: any) => fn(),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      FlatList: 'FlatList',
      View: 'View',
      Modal: 'Modal',
      KeyboardAvoidingView: 'Keyboard',
      Platform: { OS: 'android' },
      useWindowDimensions: () => ({ width: 390, height: 844 }),
    },
    '@rn-primitives/dialog': { Root: 'Dialog', Content: 'Content', Title: 'Title' },
    '@/lib/language': { useTranslation: () => ({ t: (s: string) => s }) },
    './button': { Button: 'Button' },
    './input': { Input: 'Input' },
    './text': { Text: 'Text' },
    './icon': { Icon: 'Icon' },
    './safe-area': { ModalSafeAreaProvider: 'Provider', SafeAreaView: 'SafeArea' },
  };
  const module: any = { exports: {} };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/components/ui/multi-select.tsx', 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
      jsx: 'automatic',
    }).code,
  )(
    (name: string) => {
      if (name.startsWith('lucide-react-native/icons/'))
        return { __esModule: true, default: 'Icon' };
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  const props = {
    label: 'Invite friends',
    options: Array.from({ length: 20 }, (_, i) => ({ value: `${i}`, label: `Friend ${i + 1}` })),
    value: ['0'],
    onChange: (next: string[]) => {
      props.value = next;
    },
  };
  const render = () => {
    cursor = 0;
    return walk(module.exports.MultiSelect(props));
  };
  render()
    .find((n) => n.props.accessibilityRole === 'combobox')
    .props.onPress();
  render()
    .find((n) => n.type === 'Input')
    .props.onChangeText('Friend 20');
  let list = render().find((n) => n.type === 'FlatList');
  assert.equal(list.props.data.length, 1);
  assert.ok(list.props.style.height <= 280);
  list.props.renderItem({ item: list.props.data[0] }).props.onPress();
  assert.deepEqual(props.value, ['0', '19']);
  render()
    .find((n) => n.type === 'Input')
    .props.onChangeText('');
  list = render().find((n) => n.type === 'FlatList');
  assert.equal(list.props.data.length, 20);
  assert.equal(
    list.props.renderItem({ item: props.options[0] }).props.accessibilityState.checked,
    true,
  );
  assert.equal(
    list.props.renderItem({ item: props.options[19] }).props.accessibilityState.checked,
    true,
  );
});
