import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createTranslator } from '../src/lib/i18n';

function nodes(value: any): any[] {
  return Array.isArray(value)
    ? value.flatMap(nodes)
    : value?.props
      ? [value, ...nodes(value.props.children), ...nodes(value.props.action)]
      : [];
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
function harness(
  file: string,
  admin = true,
  initialPermission: any = { granted: false, canAskAgain: true, status: 'undetermined' },
) {
  const state: any[] = [],
    effects: (() => void | (() => void))[] = [],
    cleanups: (() => void)[] = [],
    calls: any[] = [];
  let index = 0,
    permission = initialPermission,
    requests = 0;
  const props = { onOpened: () => calls.push(['opened']) };
  const accountName = { displayName: 'Maja', ready: true };
  const params: any = { session: 'invite-one' };
  const platform = { OS: 'android' };
  const social: any = {
    enabled: true,
    backend: {
      mutation: async (name: string, args: any) => {
        calls.push(['mutation', name, args.memberId]);
      },
    },
    state: { status: 'active' },
    busy: false,
    transition: null,
    connect: async () => {
      calls.push(['connect']);
    },
  };
  const store: any = {
    shared: true,
    ready: true,
    readonly: false,
    groupName: 'Friday crew',
    groupSaved: true,
    groupClosed: false,
    leftTonight: false,
    groupUnavailable: false,
    sharedStatus: 'connected',
    sharedError: '',
    pendingChanges: 0,
    plan: [],
    savedGroups: [],
    joinShared: async (...args: any[]) => {
      calls.push(['join', ...args]);
    },
    notificationGroupId: 'group-one',
    currentMemberId: 'host',
    groupAdminMemberId: 'host',
    isGroupAdmin: admin,
    groupMembers: [
      { id: 'host', name: 'Host' },
      { id: 'peer', name: 'Maja' },
    ],
    groupLifecycle: async (...args: any[]) => {
      calls.push(['lifecycle', ...args]);
    },
    leaveShared: async () => {
      calls.push(['leave']);
    },
    memberSafety: async (...args: any[]) => {
      calls.push(['safety', ...args]);
    },
    currentGroupProof: () => ({ token: 'token', memberToken: 'member' }),
  };
  const useState = (initial: any) => {
    const i = index++;
    if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
    return [
      state[i],
      (v: any) => {
        state[i] = typeof v === 'function' ? v(state[i]) : v;
      },
    ];
  };
  const useEffect = (fn: () => void, deps: any[] = []) => {
    const i = index++;
    if (!state[i] || deps.some((d, j) => d !== state[i][j])) {
      state[i] = deps;
      effects.push(fn);
    }
  };
  const hooks = {
    useState,
    useRef: (v: any) => {
      const i = index++;
      return state[i] || (state[i] = { current: v });
    },
    useEffect,
    useCallback: (fn: any, deps: any[]) => {
      const i = index++;
      if (!state[i] || deps.some((d, j) => d !== state[i].deps[j])) state[i] = { fn, deps };
      return state[i].fn;
    },
  };
  const request = async () => {
    requests++;
    permission = { granted: false, canAskAgain: true, status: 'denied' };
    return permission;
  };
  const refresh = async () => permission;
  const jsx = (type: any, props: any) => ({ type, props });
  const mocks: any = {
    '@/lib/unique-id': { uniqueId: () => 'test-unique-id' },
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react: hooks,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      View: 'View',
      ScrollView: 'ScrollView',
      Modal: 'Modal',
      ActivityIndicator: 'Spinner',
      Platform: platform,
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      Linking: {
        openSettings: async () => {
          calls.push(['settings']);
        },
      },
    },
    'expo-router': {
      useFocusEffect: (fn: () => void) => useEffect(fn, [fn]),
      useLocalSearchParams: () => params,
    },
    'expo-linking': { useLinkingURL: () => null },
    'expo-camera': {
      CameraView: 'Camera',
      useCameraPermissions: () => [permission, request, refresh],
    },
    '@/lib/store': {
      useStore: (select?: (state: any) => unknown) => (select ? select(store) : store),
    },
    '@/lib/social-context': { useSocial: () => social },
    '@/lib/use-account-name': { useAccountName: () => accountName },
    '@/lib/join-account-name': { retainJoinHash: () => '' },
    '@/lib/app-links': {
      queueJoinTarget: (p: any) =>
        p.session ? { invite: p.session, viewer: !!p.view, route: p.route } : undefined,
    },
    '@/lib/link-actions': { openQueueInApp: async () => {} },
    '@/lib/shared-protocol': {
      parseInvite: (invite: string) => ({ token: invite, baseUrl: 'https://gaute.beer' }),
    },
    '@/lib/language': { useTranslation: () => createTranslator('en') },
    '@/lib/appearance': {
      useAppTheme: () => ({ colors: { primary: '#cfa', mutedForeground: '#aaa' } }),
    },
    '@/lib/use-app-navigation': {
      useAppNavigation: () => ({
        open: (...args: any[]) => calls.push(['open', ...args]),
        back: (...args: any[]) => calls.push(['back', ...args]),
      }),
    },
    '@/lib/scan-invite': { scannedInviteTarget: () => '/join' },
    '@/lib/tonight': { beerCount: () => 0 },
    '../../convex/_generated/api': {
      api: { openEvenings: { blockGuestPerson: 'openEvenings:blockGuestPerson' } },
    },
  };
  const code = transformSync(readFileSync(file, 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const module: any = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      if (name in mocks) return mocks[name];
      if (name.startsWith('lucide-')) return { __esModule: true, default: 'Icon' };
      if (/components\/|^\.\//.test(name))
        return {
          DropdownMenu: 'DropdownMenu',
          DropdownMenuTrigger: 'DropdownMenuTrigger',
          DropdownMenuContent: 'DropdownMenuContent',
          DropdownMenuItem: 'DropdownMenuItem',
          Screen: 'Screen',
          ScreenHeader: 'Header',
          ScreenScroll: 'Scroll',
          Button: 'Button',
          Text: 'Text',
          Input: 'Input',
          Card: 'Card',
          ModalSafeAreaProvider: 'Provider',
          SafeAreaView: 'SafeArea',
          SharedQueueControls: 'SharedControls',
          InviteButton: 'Invite',
          RoundPayments: 'Rounds',
          __esModule: true,
          default: 'SavedGroups',
        };
      throw Error('Missing mock ' + name);
    },
    module,
    module.exports,
  );
  const component = module.exports.default || module.exports.InviteScanner;
  const render = () => {
    index = 0;
    return component(props);
  };
  const button = (tree: any, label: string) =>
    nodes(tree).find(
      (n) =>
        ['Button', 'DropdownMenuItem'].includes(n.type) &&
        (text(n) === label || n.props.accessibilityLabel === label),
    );
  const flush = async () => {
    for (let i = 0; i < 4; i++) {
      render();
      for (const effect of effects.splice(0)) {
        const cleanup = effect();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      }
      for (let j = 0; j < 5; j++) await Promise.resolve();
    }
    return render();
  };
  return {
    render,
    button,
    store,
    calls,
    flush,
    accountName,
    params,
    platform,
    social,
    unmount: () => cleanups.forEach((fn) => fn()),
    requests: () => requests,
  };
}

test('Group puts member removal beside each person and moves saved groups to its header', async () => {
  const h = harness('src/app/group.tsx');
  let tree = h.render();
  assert.equal(h.button(tree, 'Group activity'), undefined);
  assert.equal(h.button(tree, 'Group safety'), undefined);
  assert.equal(h.button(tree, 'Options for Host'), undefined);
  assert.ok(h.button(tree, 'Options for Maja'));
  h.button(tree, 'Remove from evening').props.onPress();
  tree = h.render();
  h.button(tree, 'Confirm removal').props.onPress();
  await h.flush();
  assert.deepEqual(h.calls[0], ['safety', 'remove-member', 'peer']);
  h.button(h.render(), 'Block').props.onPress();
  h.button(h.render(), 'Block and remove').props.onPress();
  await h.flush();
  assert.deepEqual(h.calls.slice(1, 4), [
    ['safety', 'block', 'peer'],
    // Blocking in Gaute too, so the link no longer admits them.
    ['mutation', 'openEvenings:blockGuestPerson', 'peer'],
    ['safety', 'remove-member', 'peer'],
  ]);
  h.button(h.render(), 'Your groups').props.onPress();
  assert.deepEqual(h.calls.at(-1), ['open', '/groups']);
  h.button(h.render(), 'Rename group').props.onPress();
  tree = h.render();
  assert.ok(
    nodes(tree).some((n) => n.type === 'Input' && n.props.accessibilityLabel === 'Group name'),
  );
  assert.ok(h.button(tree, 'Group options'));
  assert.equal(
    nodes(tree).filter((n) => n.type === 'Button' && text(n) === 'Leave tonight').length,
    0,
  );
  assert.ok(nodes(tree).some((n) => n.type === 'DropdownMenuItem' && text(n) === 'Leave tonight'));
  assert.equal(h.button(tree, 'Group activity'), undefined);
  assert.equal(h.button(tree, 'Group safety'), undefined);
});

test('admin must select a successor in the leave dialog before leaving, while members do not', async () => {
  const h = harness('src/app/group.tsx');
  h.button(h.render(), 'Leave tonight').props.onPress();
  let tree = h.render();
  let modal = nodes(tree).find((n) => n.type === 'Modal');
  assert.ok(text(modal).startsWith('Choose the next admin'));
  assert.equal(text(modal).includes('The group keeps going.'), false);
  assert.deepEqual(
    nodes(modal)
      .filter((n) => n.type === 'Button' && ['Cancel', 'Leave tonight'].includes(text(n)))
      .map(text),
    ['Cancel', 'Leave tonight'],
  );
  assert.equal(h.button(modal, 'Leave tonight').props.disabled, true);
  h.button(modal, 'Maja').props.onPress();
  tree = h.render();
  modal = nodes(tree).find((n) => n.type === 'Modal');
  assert.equal(h.button(modal, 'Maja').props.accessibilityState.checked, true);
  h.button(modal, 'Leave tonight').props.onPress();
  await h.flush();
  assert.equal(h.calls[0][0], 'lifecycle');
  assert.equal(h.calls[0][1], 'leave');
  assert.equal(h.calls[0][4], 'peer');
  assert.deepEqual(h.calls[1], ['leave']);
  const peer = harness('src/app/group.tsx', false);
  peer.button(peer.render(), 'Leave tonight').props.onPress();
  const peerModal = nodes(peer.render()).find((n) => n.type === 'Modal');
  assert.equal(peer.button(peerModal, 'Leave tonight').props.disabled, false);
  assert.equal(peer.button(peerModal, 'Maja'), undefined);
});

test('switching groups drops the old confirmation instead of acting on a different group', () => {
  const h = harness('src/app/group.tsx');
  h.button(h.render(), 'Leave tonight').props.onPress();
  assert.ok(nodes(h.render()).some((n) => n.type === 'Modal'));
  h.store.notificationGroupId = 'group-two';
  assert.ok(!nodes(h.render()).some((n) => n.type === 'Modal'));
});

test('scanner asks on entry once, retains denial recovery and keeps manual entry secondary', async () => {
  const h = harness('src/components/invite-scanner.tsx');
  const tree = await h.flush();
  assert.equal(h.requests(), 1);
  assert.equal(h.button(tree, 'Allow camera'), undefined);
  assert.equal(h.button(tree, 'Try again')?.type, 'Button');
  assert.equal(nodes(tree).filter((n) => n.type === 'Input').length, 1);
  assert.equal(h.button(tree, 'Enter invite link'), undefined);
  assert.equal(nodes(h.render()).filter((n) => n.type === 'Input').length, 1);
  await h.flush();
  assert.equal(h.requests(), 1);
});

test('scanner does not prompt again when access is permanently denied', async () => {
  const h = harness('src/components/invite-scanner.tsx', true, {
    granted: false,
    canAskAgain: false,
    status: 'denied',
  });
  const tree = await h.flush();
  assert.equal(h.requests(), 0);
  assert.ok(h.button(tree, 'Open settings'));
  h.button(tree, 'Open settings').props.onPress();
  assert.deepEqual(h.calls, [['settings']]);
});

test('native invite opens once after name and pending-edit gates, without a join confirmation', async () => {
  const h = harness('src/app/join.tsx');
  h.store.shared = false;
  h.store.pendingChanges = 1;
  h.accountName.displayName = '';
  await h.flush();
  assert.equal(h.calls.length, 0);
  h.accountName.displayName = 'Maja';
  await h.flush();
  assert.equal(h.calls.length, 0);
  h.store.pendingChanges = 0;
  const tree = await h.flush();
  await h.flush();
  assert.deepEqual(h.calls, [
    ['join', 'invite-one', 'Maja'],
    ['open', '/tonight', 'replace'],
  ]);
  assert.equal(h.button(tree, 'Join group'), undefined);
});

test('failed native invites retry only on request, and view links never supply a member name', async () => {
  const h = harness('src/app/join.tsx');
  h.store.shared = false;
  h.params.view = 'viewer';
  h.accountName.displayName = '';
  let attempts = 0;
  h.store.joinShared = async (...args: any[]) => {
    h.calls.push(['join', ...args]);
    if (++attempts === 1) throw Error('Offline');
  };
  let tree = await h.flush();
  await h.flush();
  assert.equal(attempts, 1);
  assert.ok(text(tree).includes('Offline'));
  h.button(tree, 'Try again').props.onPress();
  tree = await h.flush();
  assert.equal(attempts, 2);
  assert.deepEqual(h.calls[0], ['join', 'invite-one', undefined]);
  assert.deepEqual(h.calls.at(-1), ['open', '/tonight', 'replace']);
});

test('leaving an invite while it opens does not pull the user back on late completion', async () => {
  const h = harness('src/app/join.tsx');
  h.store.shared = false;
  let resolve!: () => void;
  h.store.joinShared = () =>
    new Promise<void>((done) => {
      resolve = done;
    });
  await h.flush();
  h.unmount();
  resolve();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(h.calls.length, 0);
});

test('web invitations remain explicit and a bare native join offers the scanner', async () => {
  const web = harness('src/app/join.tsx');
  web.store.shared = false;
  web.platform.OS = 'web';
  const tree = await web.flush();
  assert.equal(web.calls.length, 0);
  assert.ok(web.button(tree, 'Join group'));
  const native = harness('src/app/join.tsx');
  native.params.session = '';
  native.store.shared = false;
  const scanner = await native.flush();
  native.button(scanner, 'Scan to join').props.onPress();
  assert.deepEqual(native.calls, [['open', '/scan', 'replace']]);
});

test('Your groups opens the current group without rejoining and returns after a successful switch', async () => {
  const h = harness('src/components/saved-groups.tsx');
  h.store.savedGroups = [
    { invite: 'one', label: 'Current', current: true },
    { invite: 'two', label: 'Other', current: false },
  ];
  h.button(h.render(), 'Open saved group Current').props.onPress();
  assert.deepEqual(h.calls, [['opened']]);
  h.button(h.render(), 'Open saved group Other').props.onPress();
  await h.flush();
  assert.deepEqual(h.calls.slice(1), [['join', 'two'], ['opened']]);
});

test('automatic invites wait for the live session and reconnect outside the group request', async () => {
  const h = harness('src/app/join.tsx');
  h.store.shared = false;
  h.social.backend = null;
  h.social.state = { status: 'unavailable' };
  const tree = await h.flush();
  assert.equal(h.calls.length, 0);
  h.button(tree, 'Retry connection').props.onPress();
  assert.deepEqual(h.calls, [['connect']]);
  h.social.state = { status: 'active' };
  h.social.backend = {};
  h.social.busy = true;
  await h.flush();
  assert.equal(h.calls.length, 1);
  h.social.busy = false;
  await h.flush();
  assert.deepEqual(h.calls.slice(1), [
    ['join', 'invite-one', 'Maja'],
    ['open', '/tonight', 'replace'],
  ]);
});

test('opening a saved group returns to the existing Group screen instead of stacking a duplicate', () => {
  const h = harness('src/app/groups.tsx');
  h.store.savedGroups = [{ invite: 'one', label: 'Crew' }];
  const list = nodes(h.render()).find((n) => n.type === 'SavedGroups');
  list.props.onOpened();
  assert.deepEqual(h.calls, [['back', '/group']]);
});
