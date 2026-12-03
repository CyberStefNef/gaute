import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createTranslator } from '../src/lib/i18n';
import { planWhenLabel } from '../src/lib/event-display';
import { plannedBars, beerCount, PERSONAL_COUNTER } from '../src/lib/tonight';
import { connectionProblem } from '../src/lib/group-connection-toast';

type Node = { type: any; props: any };
function nodes(value: any): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  return value && typeof value === 'object' && value.props
    ? [value, ...nodes(value.props.children)]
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
function harness(file: string, overrides = {}) {
  const toasts: string[] = [];
  const routes: unknown[] = [],
    state: any[] = [];
  let index = 0,
    exploreCalls = 0;
  const store: any = {
    plan: [],
    shared: false,
    readonly: false,
    groupUnavailable: false,
    groupClosed: false,
    leftTonight: false,
    groupMembers: [],
    currentGroupProof: () => {
      throw Error('No group');
    },
    ...overrides,
  };
  const result: { data: any; error: string } = { data: [], error: '' };
  const jsx = (type: any, props: any) => ({ type, props });
  const mocks: Record<string, any> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react: {
      memo: (component: unknown) => component,
      useMemo: (create: () => unknown) => create(),
      useRef: () => ({ current: null }),
      useState: (initial: any) => {
        const key = index++;
        if (!(key in state)) state[key] = typeof initial === 'function' ? initial() : initial;
        return [
          state[key],
          (value: any) => {
            state[key] = typeof value === 'function' ? value(state[key]) : value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    'react-native-reanimated': {
      __esModule: true,
      default: { ScrollView: 'ScrollView' },
      useAnimatedRef: () => ({ current: null }),
    },
    '@/lib/use-app-navigation': {
      useAppNavigation: () => ({ open: (route: unknown) => routes.push(route) }),
    },
    '@/lib/language': { useTranslation: () => createTranslator('en') },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/store': { useStore: () => store },
    '@/lib/tonight': { plannedBars, beerCount, PERSONAL_COUNTER },
    '@/lib/group-connection-toast': { connectionProblem },
    '@/lib/use-now': { useNow: () => new Date(Date.UTC(2026, 9, 26, 12)) },
    '@/lib/event-display': { planWhenLabel },
    '@/lib/gaute-context': { useGaute: () => ({ pageChanged: () => {} }) },
    '@gaute/companion-engine/react-native': {
      CompanionScrollProvider: 'Provider',
      useCompanionScroll: () => ({}),
    },
    './gaute-spot': { useGauteSpot: () => null },
    './use-tour-target': { useTourTarget: () => {} },
    './screen': { contentStyle: {}, EmptyNote: 'EmptyNote', EmptyState: 'EmptyState' },
    './group-journey': { GroupJourney: 'GroupJourney' },
    './group-button': { GroupButton: 'GroupButton' },
    './route-guide': {
      GuideAnswers: 'GuideAnswers',
      nightAnswers: (_continuing: boolean, _t: unknown, onKind: (kind: string) => void) =>
        [
          ['one', 'One beer'],
          ['few', 'A few bars'],
          ['big', 'Big night'],
        ].map(([kind, label]) => ({ key: kind, label, answer: () => onKind(kind) })),
    },
    './invite-button': { InviteButton: 'InviteButton' },
    './saved-routes': { default: 'SavedRoutes' },
    './tonight-bar-list': { TonightBarList: 'TonightBarList' },
    './social-hub': { SocialHub: 'SocialHub' },
    './activity-feed': { ActivityFeed: 'ActivityFeed' },
    './group-friend-invites': { PendingInvitationsNotice: 'PendingInvitationsNotice' },
    '@/components/ui/menu-list': { MenuListItem: 'MenuListItem' },
    './social-entry': { SocialEntry: 'SocialEntry' },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
    './ui/card': { Card: 'Card' },
    './create-group-button': { CreateGroupButton: 'CreateGroupButton' },
    './ui/field-status': { FieldStatus: 'FieldStatus' },
    './ui/sonner': { toast: (message: string) => toasts.push(message) },
    '@/lib/use-account-name': { useAccountName: () => ({ displayName: 'Host', ready: true }) },
    './ui/dropdown-menu': Object.fromEntries(
      ['DropdownMenu', 'DropdownMenuTrigger', 'DropdownMenuContent', 'DropdownMenuItem'].map(
        (key) => [key, key],
      ),
    ),
    './plan-options': { PlanOptions: 'PlanOptions' },
    './ui/accordion': Object.fromEntries(
      ['Accordion', 'AccordionContent', 'AccordionItem', 'AccordionTrigger'].map((key) => [
        key,
        key,
      ]),
    ),
    'expo-router': { router: { push: (route: unknown) => routes.push(route) } },
    '@/lib/social-context': { useSocial: () => ({ enabled: true }), useSocialQuery: () => result },
    '../../convex/_generated/api': {
      api: { events: { upcoming: 'upcoming', groupInvitations: 'groupInvitations' } },
    },
  };
  const code = transformSync(readFileSync(file, 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const module = { exports: {} as Record<string, (props: any) => Node> };
  new Function('require', 'module', 'exports', code)(
    (key: string) => {
      if (key.startsWith('lucide-react-native/')) return { default: 'Icon' };
      assert.ok(key in mocks, key);
      return mocks[key];
    },
    module,
    module.exports,
  );
  const render = () => {
    index = 0;
    return nodes(
      (
        module.exports.default ||
        module.exports.SocialHub ||
        module.exports.GroupButton ||
        module.exports.InviteButton ||
        module.exports.CreateGroupButton
      )({
        onExplore: () => exploreCalls++,
      }),
    );
  };
  const planning = () => {
    const node = render().find(
      (node) => typeof node.type === 'function' && node.type.name === 'Timeline',
    );
    assert.ok(node);
    index = 100;
    return nodes(node.type({}));
  };
  return { store, result, routes, toasts, render, planning, explored: () => exploreCalls };
}

test('empty personal Tonight shows plans and group access without unused stop controls', () => {
  const h = harness('src/components/tonight.tsx');
  const tree = h.render();
  assert.ok(!tree.some((n) => n.type === 'Text' && ['Stops', 'No stops yet'].includes(text(n))));
  assert.ok(!tree.some((n) => n.type === 'Button' && n.props.accessibilityLabel === 'Add a bar'));
  assert.ok(!tree.some((n) => n.type === 'SocialHub'));
  assert.ok(!tree.some((n) => n.type === 'Button' && text(n) === 'Group'));
  assert.deepEqual(h.routes, []);
  // An empty night asks what kind of night it is; an answer opens the planner with it.
  assert.ok(tree.some((n) => n.type === 'Text' && text(n) === 'What kind of night?'));
  assert.ok(!tree.some((n) => n.type === 'Button' && text(n) === 'Where next?'));
  const answers = tree.find((n) => n.type === 'GuideAnswers')!.props.answers;
  assert.deepEqual(
    answers.map((answer: { label: string }) => answer.label),
    ['One beer', 'A few bars', 'Big night'],
  );
  answers[1].answer();
  assert.deepEqual(h.routes, [{ pathname: '/route', params: { kind: 'few' } }]);
});

test('adding from Explore reveals personal stops and removing the last bar hides them again', () => {
  const h = harness('src/components/tonight.tsx');
  h.store.plan = [{ id: 'stop', venueId: 'venue', done: false, beerCounts: {} }];
  let tree = h.render();
  assert.ok(tree.some((n) => n.type === 'Text' && text(n) === 'Stops'));
  const add = tree.filter((n) => n.type === 'Button' && n.props.accessibilityLabel === 'Add a bar');
  assert.equal(add.length, 1);
  add[0].props.onPress();
  assert.equal(h.explored(), 1);
  assert.ok(tree.some((n) => n.type === 'TonightBarList'));
  h.store.plan = [];
  tree = h.render();
  assert.ok(!tree.some((n) => n.type === 'TonightBarList'));
  assert.ok(!tree.some((n) => n.type === 'Button' && n.props.accessibilityLabel === 'Add a bar'));
});

test('an active group offers a compact invitation action instead of another way to Explore', () => {
  const h = harness('src/components/tonight.tsx', { shared: true });
  const tree = h.render();
  assert.ok(!tree.some((n) => n.type === 'Text' && text(n) === 'Stops'));
  assert.ok(!tree.some((n) => n.type === 'Button' && n.props.accessibilityLabel === 'Add a bar'));
  assert.equal(tree.find((n) => n.type === 'InviteButton')?.props.compact, true);
  assert.ok(tree.some((n) => n.type === 'GroupJourney'));
  assert.ok(tree.some((n) => n.props.accessibilityLabel === 'Manage group'));
  h.store.readonly = true;
  assert.ok(!h.render().some((n) => n.type === 'InviteButton'));
});

test('the existing group invitation action opens the Invite sheet', () => {
  const h = harness('src/components/invite-button.tsx', {
    ready: true,
    shared: true,
    shareUrl: 'https://example.invalid/synthetic-invite',
  });
  const button = h.render().find((n) => n.type === 'Button')!;
  assert.equal(button.props.accessibilityLabel, 'Invite');
  assert.equal(button.props.disabled, false);
  button.props.onPress();
  assert.deepEqual(h.routes, ['/invite']);
  h.store.shareUrl = '';
  assert.equal(h.render().find((n) => n.type === 'Button')!.props.disabled, true);
});

test('the group header says a connection is needed only for a real connection problem', () => {
  const subtitle = (state: Record<string, unknown>) => {
    const h = harness('src/components/tonight.tsx', {
      shared: true,
      groupMembers: [{ id: 'a' }, { id: 'b' }],
      sharedStatus: 'offline',
      sharedConnection: 'connecting',
      sharedError: '',
      ...state,
    });
    const header = h.render().find((n) => n.props.accessibilityLabel === 'Manage group')!;
    return text(header);
  };
  // Opening a saved group and restoring the identity runtime.
  assert.match(subtitle({}), /2 people/);
  assert.match(
    subtitle({ sharedError: 'Connecting to Gaute · saved changes will retry' }),
    /2 people/,
  );
  // A finished sync with an error left behind, or an edit to fix, is not a connection problem.
  assert.match(
    subtitle({ sharedStatus: 'synced', sharedError: 'Session unavailable.' }),
    /2 people/,
  );
  assert.match(subtitle({ sharedError: 'Notes can contain up to 2000 characters.' }), /2 people/);
  // Requests that failed are.
  assert.match(subtitle({ sharedError: 'Failed to fetch' }), /Connection needed/);
  assert.match(subtitle({ sharedError: 'Unauthenticated' }), /Connection needed/);
});

test('ended and unavailable groups explain the state and offer a way back without stop controls', async () => {
  let left = 0;
  const h = harness('src/components/tonight.tsx', {
    shared: true,
    groupClosed: true,
    leaveShared: async () => {
      left++;
    },
  });
  const inactive = (tree: any[]) =>
    tree.find((n) => typeof n.type === 'function' && n.type.name === 'InactiveGroup')!;
  let tree = h.render();
  assert.ok(!tree.some((n) => n.type === 'Button' && n.props.accessibilityLabel === 'Add a bar'));
  let card = inactive(tree);
  assert.equal(card.props.message, 'Tonight has ended');
  assert.equal(card.props.canCreate, true);
  // Members of an ended group that is still editable are sent to /group, not out of it.
  assert.equal(card.props.onLeave, undefined);
  card.props.onOpen();
  assert.deepEqual(h.routes, ['/group']);
  assert.ok(!tree.some((n) => n.type === 'SocialHub'));
  h.store.groupClosed = false;
  h.store.groupUnavailable = true;
  h.store.readonly = true;
  tree = h.render();
  assert.ok(!tree.some((n) => n.type === 'SocialHub'));
  assert.ok(!tree.some((n) => n.type === 'Button' && n.props.accessibilityLabel === 'Add a bar'));
  card = inactive(tree);
  assert.match(card.props.message, /can no longer be reached/);
  assert.equal(card.props.canCreate, false);
  await card.props.onLeave();
  assert.equal(left, 1);
  // Pending edits must be resolved in /group before leaving discards them.
  h.store.pendingChanges = 1;
  assert.equal(inactive(h.render()).props.onLeave, undefined);
});

test('Plans replaces raw timezone/status fields with readable dates and preserves exceptional states', () => {
  const h = harness('src/components/social-hub.tsx');
  h.result.data = [
    {
      id: 'live',
      title: 'Beer with friends',
      when: { kind: 'date', date: '2026-10-26', timeZone: 'Europe/Stockholm' },
      state: 'tentative',
      endsAt: Date.UTC(2026, 9, 27),
      needsReconfirmation: false,
    },
    {
      id: 'expired',
      title: 'Expired',
      when: { kind: 'date', date: '2026-10-25', timeZone: 'Europe/Stockholm' },
      state: 'confirmed',
      endsAt: 1,
    },
  ];
  let tree = h.planning();
  const body = tree.map(text).join(' ');
  assert.match(body, /Tonight · Time undecided/);
  assert.ok(!body.includes('Europe/Stockholm'));
  assert.ok(!body.includes('tentative'));
  assert.ok(!body.includes('2026-10-26'));
  assert.ok(!body.includes('Expired'));
  tree.find((n) => n.type === 'Button')!.props.onPress();
  assert.deepEqual(h.routes[0], { pathname: '/event/[id]', params: { id: 'live' } });
  h.result.data[0].state = 'cancelled';
  h.result.data[0].needsReconfirmation = true;
  tree = h.planning();
  assert.match(tree.map(text).join(' '), /Plan cancelled/);
  assert.match(tree.map(text).join(' '), /Reconfirm your reply/);
  // Plans sit above the feed; with plans listed the feed adds no empty message.
  assert.equal(tree.find((n) => n.type === 'ActivityFeed')!.props.quiet, true);
});

test('planning destinations stay available without a name gate and loading never pretends to be empty', () => {
  const h = harness('src/components/social-hub.tsx');
  const root = h.render();
  assert.equal(root.find((n) => n.type === 'SocialEntry')!.props.requireName, false);
  root.find((n) => n.type === 'Button' && text(n) === 'New plan')!.props.onPress();
  // The Inbox has one header entry on every tab; Plans only offers its own destinations.
  assert.ok(!root.find((n) => n.props.accessibilityLabel === 'Invitations and updates'));
  root.find((n) => n.type === 'Button' && text(n) === 'Calendar')!.props.onPress();
  assert.deepEqual(h.routes, ['/ask-friends', '/calendar']);
  h.result.data = undefined;
  assert.match(h.planning().map(text).join(' '), /Loading/);
  assert.ok(!h.planning().some((n) => n.type === 'ActivityFeed'));
  // Without plans the feed follows directly and owns the empty state.
  h.result.data = [];
  const empty = h.planning();
  assert.ok(!empty.some((n) => n.type === 'Button'));
  assert.equal(empty.find((n) => n.type === 'ActivityFeed')!.props.quiet, false);
});

test('Tonight offers group access for a personal plan without duplicating active group context', () => {
  const h = harness('src/components/group-button.tsx');
  const button = h.render().find((n) => n.type === 'Button' && text(n) === 'Plan with friends')!;
  button.props.onPress();
  assert.deepEqual(h.routes, ['/group']);
  h.store.shared = true;
  assert.equal(h.render().length, 0);
  h.store.shared = false;
  h.store.groupClosed = true;
  assert.equal(h.render().length, 0);
});

test('creating from an ended group restores the personal plan before creating and opens the new group', async () => {
  const calls: string[] = [];
  const h = harness('src/components/create-group-button.tsx', {
    ready: true,
    pendingChanges: 0,
    leaveShared: async () => {
      calls.push('restore personal plan');
    },
    createShared: async (name: string) => {
      calls.push('create ' + name);
    },
  });
  const button = h.render().find((n) => n.type === 'Button')!;
  assert.equal(text(button), 'Create new group');
  button.props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['restore personal plan', 'create Host']);
  assert.deepEqual(h.routes, ['/group']);
});

test('failed exit preserves the existing group and pending edits disable new-group creation', async () => {
  let created = false;
  const h = harness('src/components/create-group-button.tsx', {
    ready: true,
    pendingChanges: 1,
    leaveShared: async () => {
      throw Error('Your personal plan could not be read.');
    },
    createShared: async () => {
      created = true;
    },
  });
  assert.equal(h.render().find((n) => n.type === 'Button')!.props.disabled, true);
  h.store.pendingChanges = 0;
  const button = h.render().find((n) => n.type === 'Button')!;
  assert.equal(button.props.disabled, false);
  button.props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(created, false);
  assert.deepEqual(h.routes, []);
  assert.equal(
    h.render().find((n) => n.type === 'FieldStatus')!.props.description,
    'Your personal plan could not be read.',
  );
});

test('creation errors remain visible after leaving unmounts the ended-group control', async () => {
  const h = harness('src/components/create-group-button.tsx', {
    ready: true,
    leaveShared: async () => {},
    createShared: async () => {
      throw Error('Sharing unavailable. Check your connection and try again.');
    },
  });
  h.render()
    .find((n) => n.type === 'Button')!
    .props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.routes, []);
  assert.deepEqual(h.toasts, ['Sharing unavailable. Check your connection and try again.']);
});
