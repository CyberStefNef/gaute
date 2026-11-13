import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

type Element = { type: string; props: Record<string, any> };
function nodes(value: any): Element[] {
  return Array.isArray(value)
    ? value.flatMap(nodes)
    : value?.props
      ? [value, ...nodes(value.props.children)]
      : [];
}
function composer(
  ghosted = false,
  venueId?: string,
  current: any = null,
  compact = false,
  online = true,
) {
  const values: any[] = [],
    calls: any[] = [];
  let cursor = 0;
  const jsx = (type: string, props: Record<string, unknown>) => ({ type, props });
  const friends = [
    { id: 'friend-a', displayName: 'Maja Test' },
    { id: 'friend-b', displayName: 'Linnea Longname Test' },
  ];
  const mocks: Record<string, any> = {
    react: {
      useState(initial: unknown) {
        const index = cursor++;
        if (!(index in values)) values[index] = initial;
        return [
          values[index],
          (next: unknown) => {
            values[index] = next;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': { View: 'View' },
    '@/lib/social-context': {
      useSocial: () => ({
        backend: online
          ? { mutation: async (name: string, input: unknown) => calls.push({ name, input }) }
          : null,
        privacyBackend: {
          restrictGhost: async (input: unknown) => calls.push({ name: 'restrictGhost', input }),
        },
      }),
      useSocialQuery: (name: string) => ({
        data:
          name === 'ghost'
            ? {
                mode: ghosted ? 'on' : 'off',
                until: null,
                timeZone: 'Europe/Oslo',
                privacyRevision: 7,
              }
            : name === 'friends'
              ? friends
              : current,
      }),
      useSocialPrivacy: () => ({ ready: true, pending: [] }),
      useLastIntent: () => null,
    },
    '@/lib/social-privacy-queue': { pendingGhostMode: () => (ghosted ? 'on' : 'off') },
    '@/lib/language': {
      useTranslation: () => ({
        t: (text: string, args: any = {}) => text.replace(/%\{(\w+)\}/g, (_, key) => args[key]),
        locale: 'en',
      }),
    },
    '@/lib/use-now': { useNow: () => new Date('2026-11-11T18:00:00Z') },
    '@/lib/social-night': {
      resolveSocialNight: () => ({ expiresAt: Date.parse('2026-11-12T05:00:00Z') }),
    },
    '@/lib/activity-time': { activityTime: () => 'Thu, Nov 12, 06:00' },
    '@/lib/unique-id': { uniqueId: () => 'test-operation' },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '../../convex/_generated/api': {
      api: {
        social: { ghost: 'ghost', friends: 'friends', intent: 'intent', setIntent: 'setIntent' },
      },
    },
  };
  const code = transformSync(readFileSync('src/components/social-intent.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module: any = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      if (name in mocks) return mocks[name];
      if (name.startsWith('lucide-')) return { default: 'Icon' };
      if (name.startsWith('./'))
        return Object.fromEntries(
          ['Button', 'Text', 'Input', 'Card', 'SocialEntry', 'PlanOptions'].map((x) => [x, x]),
        );
      throw Error(name);
    },
    module,
    module.exports,
  );
  const render = () => {
    cursor = 0;
    return nodes(module.exports.SocialIntent({ venueId, compact }));
  };
  const find = (label: string) =>
    render().find(
      (x) =>
        x.props.accessibilityLabel === label ||
        (x.type === 'Button' && nodes(x.props.children).some((y) => y.props.children === label)),
    )!;
  const open = () =>
    find(
      current ? 'Update status' : venueId ? 'On my way' : 'Up for a beer tonight',
    ).props.onPress();
  return { render, find, open, calls };
}

test('status editing isolates friend tools and discloses names only when requested', () => {
  const h = composer();
  assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
  h.open();
  const dialog = h.render().find((x) => x.type === 'PlanOptions')!;
  assert.ok(!nodes(dialog).some((x) => x.type === 'FriendActions'));
  assert.ok(!nodes(dialog).some((x) => x.props.children === 'Linnea Longname Test'));
  h.find('View status audience').props.onPress();
  assert.ok(h.render().some((x) => x.props.children === 'Linnea Longname Test'));
  h.find('Cancel').props.onPress();
  assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
  assert.equal(h.calls.length, 0);
  h.open();
  assert.equal(h.find('View status audience').props.accessibilityState.expanded, false);
});

test('Ghost exceptions show the audience and require confirmation before sharing', async () => {
  const h = composer(true);
  h.open();
  assert.ok(h.render().some((x) => x.props.children === 'Linnea Longname Test'));
  assert.equal(h.find('Share status').props.disabled, true);
  const confirm = h.render().find((x) => x.props.accessibilityRole === 'checkbox')!;
  confirm.props.onPress();
  assert.equal(h.find('Share status').props.disabled, false);
  h.find('Share status').props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].name, 'setIntent');
  assert.equal(h.calls[0].input.ghostExceptionConfirmed, true);
  assert.equal(h.calls[0].input.privacyRevision, 7);
  assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
});

test('an invalid arrival estimate stays in the editor without publishing', () => {
  const h = composer(false, 'synthetic-venue');
  h.open();
  h.render()
    .find((x) => x.type === 'Input')!
    .props.onChangeText('999');
  h.find('Share status').props.onPress();
  assert.equal(h.calls.length, 0);
  assert.ok(h.render().some((x) => x.props.accessibilityRole === 'alert'));
  assert.ok(h.render().some((x) => x.type === 'PlanOptions'));
});

test('compact Tonight status keeps withdrawal available inside its editor', () => {
  const h = composer(
    false,
    'synthetic-venue',
    { kind: 'heading', operationId: 'intent-test', expiresAt: Date.parse('2026-11-12T05:00:00Z') },
    true,
  );
  assert.ok(!h.render().some((x) => x.props.children === 'Stop sharing status'));
  h.find('Update status').props.onPress();
  const dialog = h.render().find((x) => x.type === 'PlanOptions')!;
  assert.ok(nodes(dialog).some((x) => x.props.children === 'Stop sharing status'));
});

test('offline Tonight status still exposes queued withdrawal outside the connection gate', async () => {
  const h = composer(
    false,
    'synthetic-venue',
    {
      kind: 'heading',
      operationId: 'offline-intent',
      expiresAt: Date.parse('2026-11-12T05:00:00Z'),
    },
    true,
    false,
  );
  assert.equal(h.find('Update status').props.disabled, false);
  h.find('Update status').props.onPress();
  const dialog = h.render().find((x) => x.type === 'PlanOptions')!;
  const gate = nodes(dialog).find((x) => x.type === 'SocialEntry')!;
  assert.ok(!nodes(gate).some((x) => x.props.children === 'Stop sharing status'));
  h.find('Stop sharing status').props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].name, 'restrictGhost');
  assert.equal(h.calls[0].input.mode, 'stop-intent');
  assert.equal(h.calls[0].input.targetOperationId, 'offline-intent');
});
