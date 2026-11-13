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

function inbox(
  groupActivity: boolean,
  data: any[] | undefined = [],
  error = '',
  mutations: string[] = [],
) {
  const jsx = (type: any, props: any) => ({ type, props });
  const mocks: Record<string, unknown> = {
    react: {
      useState: (initial: unknown) => [
        typeof initial === 'function' ? initial() : initial,
        () => {},
      ],
      useEffect: (effect: () => void) => effect(),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    '@/lib/store': {
      useStore: (select: (state: any) => unknown) =>
        select({ shared: true, readonly: false, groupNotifications: groupActivity ? [{}] : [] }),
    },
    '@/lib/social-context': {
      useSocial: () => ({
        backend: {
          mutation: async (name: string) => {
            mutations.push(name);
          },
        },
      }),
      useSocialQuery: () => ({ data, error }),
    },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open() {} }) },
    '@/lib/language': { useTranslation: () => ({ t: (key: string) => key, locale: 'en' }) },
    '@/lib/use-now': { useNow: () => new Date(0) },
    '@/lib/activity-time': { activityTime: () => 'Now' },
    '../../convex/_generated/api': {
      api: { social: { inbox: 'inbox', readAllInbox: 'readAllInbox' } },
    },
  };
  const code = transformSync(readFileSync('src/app/social-inbox.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module: any = { exports: {} };
  new Function('require', 'module', 'exports', code + '\nmodule.exports.Inbox = Inbox;')(
    (name: string) => {
      if (name in mocks) return mocks[name];
      if (name.startsWith('lucide-')) return { default: 'Icon' };
      if (name.startsWith('@/components/'))
        return Object.fromEntries(
          [
            'GroupFriendInvitations',
            'Icon',
            'EmptyState',
            'Screen',
            'ScreenHeader',
            'ScreenScroll',
            'SocialEntry',
            'Text',
            'Button',
            'MenuListItem',
          ].map((component) => [component, component]),
        );
      throw Error(name);
    },
    module,
    module.exports,
  );
  return module.exports;
}

test('incoming group activity prevents an empty-inbox message', () => {
  const tree = nodes(inbox(true).Inbox());
  assert.ok(!tree.some((node) => node.type === 'EmptyState'));
});

test('an entirely empty inbox explains where invitations will appear', () => {
  const empty = nodes(inbox(false).Inbox()).find((node) => node.type === 'EmptyState');
  assert.equal(empty?.props.title, 'No updates yet');
  assert.equal(empty?.props.description, 'Invitations and updates from friends will appear here.');
});

test('an inbox request failure is not presented as an empty inbox', () => {
  const tree = nodes(inbox(false, undefined, 'Connection unavailable').Inbox());
  assert.ok(!tree.some((node) => node.type === 'EmptyState'));
  assert.ok(tree.some((node) => node.props.children === 'Connection unavailable'));
});

test('reading an inbox does not require choosing a public name', () => {
  const tree = nodes(inbox(false).default());
  assert.equal(tree.find((node) => node.type === 'SocialEntry')?.props.requireName, false);
});

test('opening the inbox reads every update while keeping this visit’s unread markers', () => {
  const mutations: string[] = [];
  const update = { id: 'u1', kind: 'check-in', displayName: 'Ada', createdAt: 0, read: false };
  const tree = nodes(inbox(false, [update], '', mutations).Inbox());
  assert.deepEqual(mutations, ['readAllInbox']);
  assert.equal(tree.find((node) => node.type === 'MenuListItem')?.props.unread, true);
});

test('an already read inbox sends no read request', () => {
  const mutations: string[] = [];
  const update = { id: 'u1', kind: 'check-in', displayName: 'Ada', createdAt: 0, read: true };
  inbox(false, [update], '', mutations).Inbox();
  assert.deepEqual(mutations, []);
});
