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
function visit({ ghosted = false, online = true, preference = 'private', failSave = false } = {}) {
  const values: any[] = [],
    calls: any[] = [],
    notices: string[] = [];
  let cursor = 0;
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const journal: any = { ready: true, pending: [], audiencePreference: preference, entries: [] };
  const owner = {
    save: async (input: any) => {
      if (failSave) throw Error('Visit history could not be saved.');
      calls.push(input);
      journal.entries.push({ ...input, venueName: 'Example pub', endedAt: null, pending: !online });
    },
    flush: async () => {},
    end: async (id: string) => {
      calls.push('end');
      journal.entries.find((x: any) => x.operationId === id).endedAt = Date.now();
    },
    restrict: async () => {
      calls.push('restrict');
    },
    setAudiencePreference: async (value: string) => {
      journal.audiencePreference = value;
    },
  };
  const mocks: Record<string, any> = {
    react: {
      useState(initial: unknown) {
        const i = cursor++;
        if (!(i in values)) values[i] = initial;
        return [
          values[i],
          (value: unknown) => {
            values[i] = value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    'zustand/react/shallow': { useShallow: (value: unknown) => value },
    '@/lib/store': { useStore: (select: any) => select({ shared: false, readonly: false }) },
    '@/lib/social-context': {
      useSocial: () => ({
        backend: online ? {} : null,
        privacyBackend: { getVisitJournal: () => owner },
      }),
      useSocialQuery: (name: string) => ({
        data:
          name === 'ghost' && online
            ? {
                mode: ghosted ? 'tonight' : 'off',
                until: null,
                timeZone: 'Europe/Oslo',
                privacyRevision: 3,
              }
            : name === 'friends'
              ? [{ id: 'friend', displayName: 'Maja Test' }]
              : null,
      }),
      useSocialPrivacy: () => ({ ready: true, pending: [] }),
      useVisitJournal: () => journal,
    },
    '@/lib/social-privacy-queue': { pendingGhostMode: () => (ghosted ? 'tonight' : 'off') },
    '@/lib/social-visit-journal': { journalVisits: () => journal.entries },
    './ui/sonner': { toast: (message: string) => notices.push(message) },
    '@/lib/catalogue-provider': {
      useCatalogueData: () => ({ venues: [{ id: 'synthetic-place', name: 'Example pub' }] }),
    },
    '@/lib/language': { useTranslation: () => ({ t: (text: string) => text, locale: 'en' }) },
    '@/lib/use-now': { useNow: () => new Date('2026-11-11T18:00:00Z') },
    '@/lib/social-night': {
      resolveSocialNight: () => ({ expiresAt: Date.parse('2026-11-12T05:00:00Z') }),
    },
    '@/lib/activity-time': { activityTime: () => '06:00' },
    '@/lib/unique-id': { uniqueId: () => 'visit-test' },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open() {} }) },
    '../../convex/_generated/api': {
      api: { social: { ghost: 'ghost', groupChoice: 'group', friends: 'friends' } },
    },
  };
  const code = transformSync(readFileSync('src/components/visit-check-in.tsx', 'utf8'), {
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
          [
            'Button',
            'Text',
            'SocialEntry',
            'SocialIntent',
            'PlanOptions',
            'DropdownMenu',
            'DropdownMenuTrigger',
            'DropdownMenuContent',
            'DropdownMenuItem',
          ].map((x) => [x, x]),
        );
      throw Error(name);
    },
    module,
    module.exports,
  );
  const render = () => {
    cursor = 0;
    return nodes(module.exports.VisitCheckIn({ venueId: 'synthetic-place', primary: true }));
  };
  const button = (label: string, dialog = false) => {
    const tree = render();
    const scope = dialog ? nodes(tree.find((x) => x.type === 'PlanOptions')) : tree;
    return scope.find(
      (x) => x.type === 'Button' && nodes(x.props.children).some((y) => y.props.children === label),
    )!;
  };
  return { render, calls, notices, button, open: () => button('Check in').props.onPress() };
}

test('Tonight arrival defers audience controls until requested and cancellation does not write', () => {
  const h = visit();
  assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
  assert.ok(!h.render().some((x) => x.props.accessibilityLabel === 'Visit audience'));
  h.open();
  assert.ok(h.render().some((x) => x.type === 'PlanOptions'));
  assert.equal(h.calls.length, 0);
  h.button('Cancel', true).props.onPress();
  assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
  assert.equal(h.calls.length, 0);
});

for (const setup of [
  { ghosted: true, preference: 'friends' },
  { online: false, preference: 'friends' },
]) {
  test(`visit saving remains private when ${setup.ghosted ? 'Ghost is active' : 'offline'}`, async () => {
    const h = visit(setup);
    h.open();
    h.button('Check in', true).props.onPress();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].audience, 'private');
    assert.equal(h.calls[0].venueId, 'synthetic-place');
    assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
    assert.ok(h.button('Checked in'));
    assert.deepEqual(h.notices, ['Checked in']);
  });
}

test('successful check-in dismisses the composer and reopens as status without a duplicate save action', async () => {
  const h = visit();
  h.open();
  h.button('Check in', true).props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
  h.button('Checked in').props.onPress();
  assert.ok(h.render().some((x) => x.props.children === 'Only you can see this check-in.'));
  assert.equal(h.button('Check in', true), undefined);
  assert.equal(h.calls.length, 1);
  h.button('End check-in', true).props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!h.render().some((x) => x.type === 'PlanOptions'));
  assert.ok(h.button('Check in'));
  assert.deepEqual(h.calls.slice(1), ['end']);
});

test('a failed save keeps the composer open with an error and no success confirmation', async () => {
  const h = visit({ failSave: true });
  h.open();
  h.button('Check in', true).props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(h.render().some((x) => x.type === 'PlanOptions'));
  assert.ok(
    h
      .render()
      .some(
        (x) =>
          x.props.accessibilityRole === 'alert' &&
          x.props.children === 'Visit history could not be saved.',
      ),
  );
  assert.equal(h.notices.length, 0);
});
