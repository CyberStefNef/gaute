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
function journey(readonly = false) {
  const values: any[] = [],
    calls: unknown[] = [];
  let cursor = 0;
  const bar = {
    id: 'beer',
    venueId: 'synthetic-pub',
    venue: 'Example pub',
    done: false,
  };
  const state = {
    readonly,
    currentMemberId: 'alex',
    plan: [bar],
    groupMembers: [{ id: 'alex', name: 'Alex Test', travel: { venueId: bar.venueId } }],
    groupTravel: {
      venueId: bar.venueId,
      startedAt: new Date().toISOString(),
      arrivesAt: new Date(Date.now() + 900000).toISOString(),
    },
    journey: async (...args: unknown[]) => {
      calls.push(args);
    },
  };
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const mocks: Record<string, any> = {
    react: {
      useEffect() {},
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
    'zustand/react/shallow': { useShallow: (x: unknown) => x },
    '@/lib/store': { useStore: (select: any) => select(state) },
    '@/lib/social-context': {
      useSocial: () => ({}),
      useVisitJournal: () => ({ ready: true }),
    },
    '@/lib/social-visit-journal': { journalVisits: () => [] },
    '@/lib/social-night': {},
    '@/lib/unique-id': {},
    '@/lib/language': { useTranslation: () => ({ t: (x: string) => x }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    'lucide-react-native/icons/users': { __esModule: true, default: 'Users' },
    '@/lib/tonight': {
      plannedBars: () => [{ bar, entries: [bar], done: false }],
    },
    './tonight-bar': { TonightBar: 'TonightBar' },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
    './ui/card': { Card: 'Card' },
    './ui/dropdown-menu': { DropdownMenuItem: 'DropdownMenuItem' },
    './ui/accordion': Object.fromEntries(
      ['Accordion', 'AccordionContent', 'AccordionItem', 'AccordionTrigger'].map((x) => [x, x]),
    ),
  };
  const code = transformSync(readFileSync('src/components/group-journey.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module: any = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  const render = () => {
    cursor = 0;
    return nodes(module.exports.GroupJourney());
  };
  return { render, calls };
}
function labelled(tree: any[], type: string, label: string) {
  return tree.find((x) => x.type === type && nodes(x).some((y) => y.props.children === label));
}
test('travelling stop edits ETA through its menu and commits the selected duration through the journey owner', async () => {
  const h = journey();
  let tree = h.render();
  assert.equal(labelled(tree, 'Button', 'Change arrival'), undefined);
  const stop = tree.find((x) => x.type === 'TonightBar');
  assert.ok(
    nodes(stop.props.action).some(
      (x) => typeof x.type === 'function' && x.type.name === 'ArrivalEstimate',
    ),
  );
  assert.ok(labelled(nodes(stop.props.action), 'Button', 'We’re here'));
  // Names say what they mean instead of standing alone under the stop.
  assert.ok(
    nodes(stop.props.children).some((x) => x.props.accessibilityLabel === 'On the way: %{names}'),
  );
  labelled(nodes(stop.props.menuActions), 'DropdownMenuItem', 'Change arrival').props.onPress();
  tree = h.render();
  tree
    .find(
      (x) =>
        x.type === 'Button' &&
        x.props.accessibilityLabel === 'Arrive in %{minutes} minutes' &&
        nodes(x).some((y) => Array.isArray(y.props.children) && y.props.children.includes(30)),
    )
    .props.onPress();
  tree = h.render();
  labelled(tree, 'Button', 'Update arrival').props.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.calls, [['travel', 'synthetic-pub', 30]]);
  assert.equal(labelled(h.render(), 'Button', 'Update arrival'), undefined);
});
test('read-only travelling stops retain ETA without an arrival mutation control', () => {
  const h = journey(true),
    stop = h.render().find((x) => x.type === 'TonightBar');
  assert.ok(
    nodes(stop.props.action).some(
      (x) => typeof x.type === 'function' && x.type.name === 'ArrivalEstimate',
    ),
  );
  assert.equal(labelled(nodes(stop.props.action), 'Button', 'We’re here'), undefined);
  assert.deepEqual(h.calls, []);
});
