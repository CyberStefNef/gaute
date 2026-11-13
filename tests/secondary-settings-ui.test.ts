import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function walk(value: any): any[] {
  return Array.isArray(value)
    ? value.flatMap(walk)
    : value?.props
      ? [value, ...walk(value.props.children)]
      : [];
}
function label(value: any): string {
  return Array.isArray(value)
    ? value.map(label).join('')
    : value?.props
      ? label(value.props.children)
      : typeof value === 'string'
        ? value
        : '';
}
function quietHours(value: any) {
  const state: any[] = [];
  const writes: any[] = [];
  let cursor = 0;
  const jsx = (type: any, props: any) => ({ type, props });
  const mocks: any = {
    '@/lib/clipboard': { copyText: async () => {} },
    '@/lib/unique-id': { uniqueId: () => 'test-unique-id' },
    react: {
      useState(initial: any) {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [
          state[index],
          (next: any) => {
            state[index] = next;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    'convex/server': { makeFunctionReference: (name: string) => name },
    '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
    '@/lib/social-context': {},
    '@/lib/notifications': {},
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open() {} }) },
  };
  const source = transformSync(readFileSync('src/app/social-notifications.tsx', 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const module: any = { exports: {} };
  new Function(
    'require',
    'module',
    'exports',
    source + '\nmodule.exports.QuietHours = QuietHours;',
  )(
    (name: string) => {
      if (name in mocks) return mocks[name];
      if (name.startsWith('lucide-')) return {};
      if (name.startsWith('@/components/'))
        return Object.fromEntries(
          [
            'Screen',
            'ScreenHeader',
            'ScreenScroll',
            'SocialEntry',
            'SettingsSection',
            'SettingToggle',
            'TimeInput',
            'Icon',
            'Text',
            'Button',
            'MenuListItem',
          ].map((key) => [key, key]),
        );
      throw Error(name);
    },
    module,
    module.exports,
  );
  return {
    writes,
    render() {
      cursor = 0;
      return module.exports.QuietHours({
        value,
        disabled: false,
        save: async (next: any) => {
          writes.push(next);
        },
      });
    },
  };
}
const preference = (enabled: boolean) => ({
  alerts: { invitations: true, reminders: false, checkIns: false },
  quiet: { enabled, startsMinute: 1320, endsMinute: 480, timeZone: 'America/New_York' },
});

test('quiet hours toggle preserves the saved schedule and its timezone in both directions', async () => {
  for (const enabled of [false, true]) {
    const value = preference(enabled),
      h = quietHours(value),
      nodes = walk(h.render());
    assert.equal(nodes.filter((node) => node.type === 'TimeInput').length, enabled ? 2 : 0);
    await nodes.find((node) => node.type === 'SettingToggle').props.onPress();
    assert.deepEqual(h.writes, [
      { alerts: value.alerts, quiet: { ...value.quiet, enabled: !enabled } },
    ]);
  }
});

test('editing quiet hours saves the chosen time without rezoning an existing schedule', async () => {
  const value = preference(true),
    h = quietHours(value);
  const start = walk(h.render()).find(
    (node) => node.type === 'TimeInput' && node.props.label === 'From',
  );
  start.props.onChange('21:30');
  const save = walk(h.render()).find(
    (node) => node.type === 'Button' && label(node) === 'Save quiet hours',
  );
  assert.equal(save.props.disabled, false);
  await save.props.onPress();
  assert.deepEqual(h.writes, [
    { alerts: value.alerts, quiet: { ...value.quiet, startsMinute: 1290 } },
  ]);
});

test('friend options expose mute, remove and block without a person-report action', () => {
  const state: any[] = [],
    calls: any[] = [];
  let cursor = 0;
  const friend = { id: 'friend-one', displayName: 'Maja', muted: false };
  const jsx = (type: any, props: any) => ({ type, props });
  const mocks: any = {
    '@/lib/clipboard': { copyText: async () => {} },
    '@/lib/unique-id': { uniqueId: () => 'test-unique-id' },
    react: {
      useState(initial: any) {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [
          state[index],
          (value: any) => {
            state[index] = value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    '@/lib/use-app-navigation': {
      useAppNavigation: () => ({ open: (route: any) => calls.push(route) }),
    },
    'expo-clipboard': {},
    'react-native-qrcode-svg': { __esModule: true, default: 'QRCode' },
    '@/lib/social-context': {
      useSocial: () => ({ backend: {} }),
      useSocialQuery: (query: string) => ({
        data: query === 'me' ? { displayName: 'Visual Reviewer' } : [friend],
      }),
    },
    '@/lib/social-links': {},
    '@/lib/link-actions': {},
    '@/lib/language': {
      useTranslation: () => ({
        t: (value: string, params: any = {}) => value.replace('%{v0}', params.v0 ?? ''),
      }),
    },
    '../../convex/_generated/api': {
      api: { people: { me: 'me' }, social: { friends: 'friends' } },
    },
  };
  const module: any = { exports: {} };
  const source = transformSync(readFileSync('src/app/manage-friends.tsx', 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  new Function('require', 'module', 'exports', source + '\nmodule.exports.FriendList=FriendList;')(
    (name: string) => {
      if (name in mocks) return mocks[name];
      if (name.startsWith('lucide-')) return {};
      if (name.startsWith('@/components/'))
        return Object.fromEntries(
          [
            'Screen',
            'ScreenHeader',
            'ScreenScroll',
            'SocialEntry',
            'PlanOptions',
            'DropdownMenu',
            'DropdownMenuTrigger',
            'DropdownMenuContent',
            'DropdownMenuItem',
            'Icon',
            'Text',
            'Button',
          ].map((key) => [key, key]),
        );
      throw Error(name);
    },
    module,
    module.exports,
  );
  const render = () => {
    cursor = 0;
    return walk(module.exports.FriendList());
  };
  assert.ok(render().some((node) => node.props.accessibilityLabel === 'Options for Maja'));
  assert.ok(render().some((node) => node.type === 'DropdownMenuContent'));
  assert.equal(
    render().some((node) => node.type === 'PlanOptions'),
    false,
  );
  const actions = render()
    .filter((node) => node.type === 'DropdownMenuItem')
    .map(label);
  assert.deepEqual(actions, ['Mute activity', 'Remove friend', 'Block']);
  assert.deepEqual(calls, []);
  assert.equal(
    render().some((node) => node.type === 'PlanOptions'),
    false,
  );
});
