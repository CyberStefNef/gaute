import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createTranslator } from '../src/lib/i18n';
import { planWhenLabel } from '../src/lib/event-display';

type Node = { type: string; props: any };
function nodes(value: any): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  return value && typeof value === 'object' && value.props
    ? [value, ...nodes(value.props.children)]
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
function page(organizer = true, others = false) {
  const data: any = {
    restricted: false,
    title: 'Beer with friends',
    note: '',
    when: { kind: 'date', date: '2026-10-26', timeZone: 'Europe/Stockholm' },
    place: 'At Gaute’s',
    venueId: null,
    organizer,
    organizerName: 'Stefan',
    state: 'tentative',
    revision: 3,
    scheduleRevision: 2,
    audienceRevision: 4,
    ownResponse: organizer ? 'in' : 'none',
    sharingResponse: false,
    needsReconfirmation: false,
    reminderMinutes: 30,
    audience: [
      { personId: 'host', displayName: 'Stefan' },
      ...(others || !organizer ? [{ personId: 'guest', displayName: 'Maja' }] : []),
    ],
    responses: [
      { personId: 'host', displayName: 'Stefan', response: 'in', needsReconfirmation: false },
    ],
    canSuggestPlace: organizer,
    suggestionRevision: 0,
    ownPlaceSuggestion: null,
    placeSuggestions: [],
    eveningLinked: false,
    eveningKey: null,
  };
  const calls: { ref: string; args: any }[] = [],
    shares: string[] = [];
  let ghost: any = { mode: 'off' };
  let index = 0;
  const states: any[] = [];
  const jsx = (type: string, props: any) => ({ type, props });
  const mocks: Record<string, any> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    '@/lib/clipboard': { copyText: async () => {} },
    '@/lib/unique-id': { uniqueId: () => 'test-unique-id' },
    react: {
      useState: (initial: any) => {
        const key = index++;
        if (!(key in states)) states[key] = typeof initial === 'function' ? initial() : initial;
        return [
          states[key],
          (value: any) => {
            states[key] = typeof value === 'function' ? value(states[key]) : value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open: () => {} }) },
    'expo-clipboard': { setStringAsync: async () => {} },
    '@/lib/social-context': {
      useSocial: () => ({
        backend: {
          mutation: async (ref: string, args: any) => {
            calls.push({ ref, args });
            if (ref === 'createInvite')
              return { inviteId: 'invite', token: 'scoped', expiresAt: Date.now() + 10000 };
          },
        },
        state: { status: 'active', personId: organizer ? 'host' : 'guest' },
      }),
      useSocialQuery: (ref: string) => ({
        data:
          ref === 'ghost'
            ? ghost
            : ref === 'friends'
              ? [
                  { id: 'guest', displayName: 'Maja' },
                  { id: 'new-friend', displayName: 'Liv' },
                ]
              : data,
        error: '',
      }),
    },
    '@/lib/language': { useTranslation: () => createTranslator('en') },
    '@/lib/shared-protocol': { SHARED_BASE_URL: 'https://example.test' },
    '@/lib/social-links': { socialInviteLink: () => 'https://example.test/invite' },
    '@/lib/link-actions': {
      shareLink: async (url: string) => {
        shares.push(url);
        return true;
      },
    },
    '@/lib/event-display': { planWhenLabel },
    '@/lib/store': { useStore: () => ({ shared: false, readonly: false, groupMembers: [] }) },
    './event-form': { EventForm: 'EventForm' },
    './event-place-suggestions': { EventPlaceSuggestions: 'EventPlaceSuggestions' },
    './plan-options': { PlanOptions: 'PlanOptions' },
    './ui/text': { Text: 'Text' },
    './ui/button': { Button: 'Button' },
    './ui/multi-select': { MultiSelect: 'MultiSelect' },
    './ui/checkbox': { Checkbox: 'Checkbox' },
    './ui/icon': { Icon: 'Icon' },
    '../../convex/_generated/api': {
      api: {
        events: new Proxy({}, { get: (_, key) => key }),
        social: { ghost: 'ghost', friends: 'friends' },
      },
    },
  };
  const code = transformSync(readFileSync('src/components/event-details.tsx', 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const module = { exports: {} as { EventDetails: (props: any) => Node } };
  new Function('require', 'module', 'exports', code)(
    (key: string) => {
      if (key.startsWith('lucide-react-native/icons/'))
        return { __esModule: true, default: 'Icon' };
      assert.ok(key in mocks, key);
      return mocks[key];
    },
    module,
    module.exports,
  );
  const render = () => {
    index = 0;
    return nodes(module.exports.EventDetails({ id: 'event' }));
  };
  const button = (text: string) => {
    const result = render().find(
      (n) => n.type === 'Button' && (label(n) === text || n.props.accessibilityLabel === text),
    );
    assert.ok(result, text);
    return result;
  };
  const settle = async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  };
  return {
    data,
    render,
    button,
    calls,
    shares,
    settle,
    ghost: (value: any) => {
      ghost = value;
    },
  };
}

test('an organizer alone sees a short plan, invitations and confirmation without a self-RSVP or self-suggestions', () => {
  const h = page();
  const tree = h.render();
  const text = tree.map(label).join(' ');
  assert.ok(h.button('Invite friends'));
  assert.ok(h.button('Confirm plan'));
  assert.ok(!text.includes('Your response'));
  assert.ok(!text.includes('Shared responses'));
  assert.ok(!text.includes('2026-10-26'));
  assert.ok(!text.includes('Europe/Stockholm'));
  assert.ok(!text.includes('tentative'));
  assert.ok(!tree.some((n) => n.type === 'EventPlaceSuggestions'));
  assert.ok(!tree.some((n) => n.type === 'Checkbox'));
  assert.ok(!text.includes('Clear my reply'));
  assert.ok(!text.includes('Withdraw unused group invites'));
});

test('menu isolates editing and requires confirmation before cancelling a plan', async () => {
  const h = page();
  h.button('Plan options').props.onPress();
  h.button('Edit plan').props.onPress();
  assert.ok(h.render().some((n) => n.type === 'EventForm'));
  assert.ok(!h.render().some((n) => n.type === 'EventPlaceSuggestions'));
  assert.ok(!h.render().some((n) => n.type === 'Button' && label(n) === 'Invite friends'));
  h.button('Cancel').props.onPress();
  h.button('Plan options').props.onPress();
  h.button('Cancel plan').props.onPress();
  assert.equal(h.calls.length, 0);
  h.button('Cancel plan').props.onPress();
  await h.settle();
  assert.deepEqual(h.calls[0], { ref: 'cancel', args: { id: 'event', expectedRevision: 3 } });
});

test('link sharing remains available separately from direct friend invitations', async () => {
  const h = page();
  h.button('Invite friends').props.onPress();
  assert.equal(h.calls.length, 0);
  h.button('Share invite link').props.onPress();
  await h.settle();
  assert.equal(h.calls[0].ref, 'createInvite');
  assert.equal(h.shares.length, 1);
  h.button('Plan options').props.onPress();
  h.button('Revoke last invite link').props.onPress();
  await h.settle();
  assert.equal(h.calls[1].ref, 'revokeInvite');
});

test('invitee replies stay private by default and bind consent to the actual schedule and audience', async () => {
  const h = page(false);
  const checkbox = () => h.render().find((n) => n.type === 'Checkbox')!;
  assert.equal(checkbox().props.checked, false);
  checkbox().props.onCheckedChange(true);
  assert.equal(checkbox().props.checked, true);
  h.data.audienceRevision = 5;
  h.data.sharingResponse = false;
  assert.equal(checkbox().props.checked, false);
  h.button("I'm in").props.onPress();
  await h.settle();
  assert.deepEqual(h.calls[0].args, {
    id: 'event',
    response: 'in',
    shareResponse: false,
    ghostExceptionConfirmed: false,
    expectedScheduleRevision: 2,
    expectedAudienceRevision: 5,
  });
});

test('participant proposals remain available after acceptance and incomplete privacy state cannot send actions', () => {
  const h = page(false);
  h.data.canSuggestPlace = true;
  assert.ok(h.render().some((n) => n.type === 'EventPlaceSuggestions'));
  h.ghost(undefined);
  assert.equal(h.button("I'm in").props.disabled, true);
  h.ghost({ mode: 'indefinite' });
  assert.equal(h.button("I'm in").props.disabled, true);
  h.render()
    .find((n) => n.type === 'Checkbox' && n.props.accessibilityLabel.startsWith('Share only'))!
    .props.onCheckedChange(true);
  assert.equal(h.button("I'm in").props.disabled, false);
});

test('reminders are available for timed events without a permanent settings panel', async () => {
  const h = page();
  h.data.when = {
    kind: 'time',
    start: Date.UTC(2026, 9, 26, 18),
    end: Date.UTC(2026, 9, 26, 20),
    timeZone: 'Europe/Stockholm',
  };
  assert.ok(!h.render().some((n) => n.props.accessibilityRole === 'radiogroup'));
  h.button('Plan options').props.onPress();
  h.button('Reminder').props.onPress();
  h.button('60 min before').props.onPress();
  await h.settle();
  assert.deepEqual(h.calls[0], { ref: 'setReminder', args: { id: 'event', minutes: 60 } });
});

test('the organizer can still reconfirm participation after editing a schedule through Plan options', async () => {
  const h = page();
  h.data.needsReconfirmation = true;
  h.button('Plan options').props.onPress();
  h.button('Reconfirm my reply').props.onPress();
  h.button("I'm in").props.onPress();
  await h.settle();
  assert.equal(h.calls[0].ref, 'respond');
  assert.equal(h.calls[0].args.expectedScheduleRevision, 2);
  assert.equal(h.calls[0].args.expectedAudienceRevision, 4);
  assert.equal(h.calls[0].args.shareResponse, false);
});

test('existing plans invite selected friends in app and exclude people already invited', async () => {
  const h = page(true, true);
  h.button('Invite friends').props.onPress();
  const picker = h.render().find((n) => n.type === 'MultiSelect')!;
  assert.deepEqual(picker.props.options, [{ value: 'new-friend', label: 'Liv' }]);
  assert.equal(h.button('Send invitation').props.disabled, true);
  picker.props.onChange(['new-friend']);
  assert.equal(h.button('Send invitation').props.disabled, false);
  h.button('Send invitation').props.onPress();
  await h.settle();
  assert.deepEqual(h.calls, [
    {
      ref: 'addMembers',
      args: {
        id: 'event',
        invitees: ['new-friend'],
        ghostExceptionConfirmed: false,
      },
    },
  ]);
  assert.equal(h.shares.length, 0);
  assert.ok(h.render().some((n) => label(n) === 'Invitations sent'));
});
