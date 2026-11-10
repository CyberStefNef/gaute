import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function screen() {
  let index = 0;
  const states: any[] = [];
  const calls: any[] = [];
  const joins: any[] = [];
  const destinations: string[] = [];
  const me = { displayName: 'Bob' };
  const store = {
    ready: true,
    pendingChanges: 0,
    joinShared: async (...args: any[]) => {
      joins.push(args);
    },
  };
  const jsx = (type: string, props: any) => ({ type, props });
  const mocks: Record<string, any> = {
    react: {
      useState: (initial: any) => {
        const key = index++;
        if (!(key in states)) states[key] = initial;
        return [
          states[key],
          (value: any) => {
            states[key] = value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    'zustand/react/shallow': { useShallow: (fn: any) => fn },
    '@/lib/social-context': {
      useSocial: () => ({
        backend: {
          mutation: async (ref: string, args: any) => {
            calls.push({ ref, args });
            return { token: 'synthetic-token' };
          },
        },
        busy: false,
        transition: false,
      }),
      useSocialQuery: (ref: string) => ({
        data:
          ref === 'me'
            ? me
            : [
                {
                  id: 'invitation',
                  displayName: 'Alice',
                  groupInvitation: true,
                },
              ],
        error: '',
      }),
    },
    '@/lib/store': { useStore: (fn: any) => fn(store) },
    '@/lib/shared-protocol': { parseInvite: () => ({ token: 'synthetic-token' }) },
    '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
    '@/lib/use-app-navigation': {
      useAppNavigation: () => ({ open: (to: string) => destinations.push(to) }),
    },
    '../../convex/_generated/api': {
      api: {
        people: { me: 'me' },
        social: { inbox: 'inbox' },
        groupPrivacy: { openFriendInvitation: 'open', declineFriendInvitation: 'decline' },
      },
    },
    './social-entry': { SocialEntry: 'SocialEntry' },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
    './ui/checkbox': { Checkbox: 'Checkbox' },
    './ui/multi-select': { MultiSelect: 'MultiSelect' },
    './ui/menu-list': { MenuListItem: 'MenuListItem' },
  };
  const code = transformSync(readFileSync('src/components/group-friend-invites.tsx', 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  function nodes(value: any): any[] {
    if (Array.isArray(value)) return value.flatMap(nodes);
    return value?.props ? [value, ...nodes(value.props.children)] : [];
  }
  function text(value: any): string {
    return Array.isArray(value)
      ? value.map(text).join('')
      : value?.props
        ? text(value.props.children)
        : typeof value === 'string'
          ? value
          : '';
  }
  function button(label: string) {
    index = 0;
    const found = nodes(module.exports.GroupFriendInvitations()).find(
      (n) => n.type === 'Button' && text(n) === label,
    );
    assert.ok(found, label);
    return found;
  }
  function notice() {
    index = 0;
    return module.exports.PendingInvitationsNotice();
  }
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  return { store, me, calls, joins, destinations, button, notice, settle };
}

test('joining is explicit and uses the existing group state owner before opening Tonight', async () => {
  const h = screen();
  assert.equal(h.calls.length, 0);
  h.button('Join group').props.onPress();
  assert.equal(h.button('Join group').props.disabled, true);
  await h.settle();
  assert.deepEqual(h.calls, [{ ref: 'open', args: { id: 'invitation', confirm: true } }]);
  assert.deepEqual(h.joins, [['synthetic-token', 'Bob']]);
  assert.deepEqual(h.destinations, ['/tonight']);
});

test('pending edits prevent joining and a missing name leads to Account before claiming', () => {
  const h = screen();
  h.store.pendingChanges = 1;
  assert.equal(h.button('Join group').props.disabled, true);
  h.store.pendingChanges = 0;
  h.me.displayName = '';
  h.button('Join group').props.onPress();
  assert.deepEqual(h.destinations, ['/account']);
  assert.equal(h.calls.length, 0);
});

test('declining never joins or navigates', async () => {
  const h = screen();
  h.button('Decline invitation').props.onPress();
  await h.settle();
  assert.deepEqual(h.calls, [{ ref: 'decline', args: { id: 'invitation' } }]);
  assert.deepEqual(h.joins, []);
  assert.deepEqual(h.destinations, []);
});

test('other tabs point at a waiting invitation instead of answering it', () => {
  const h = screen();
  const row = h.notice();
  assert.equal(row.type, 'MenuListItem');
  assert.equal(row.props.title, 'invitationsWaiting');
  row.props.onPress();
  assert.deepEqual(h.destinations, ['/social-inbox']);
  assert.equal(h.calls.length, 0);
});
