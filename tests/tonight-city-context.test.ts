import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as cities from '../src/lib/cities';
import * as tonight from '../src/lib/tonight';
import { priceLabel } from '../src/lib/price-estimates';
import type { PlannedBeer } from '../src/lib/domain';

const code = transformSync(readFileSync('src/components/tonight-bar.tsx', 'utf8'), {
  loader: 'tsx',
  format: 'cjs',
  jsx: 'automatic',
}).code;
const city: cities.City = {
  ...cities.BOOTSTRAP_CITIES.lund,
  id: 'tonight-future-context',
  name: 'Future City',
  localName: 'Future City',
  center: { latitude: 60, longitude: 17 },
  bounds: [16.9, 59.9, 17.1, 60.1],
};
const bar: PlannedBeer = {
  id: 'planned',
  kind: 'bar',
  city: city.id,
  venueId: city.id + '-pub',
  venue: 'Future pub',
  beer: 'Pils',
  price: 50,
  ml: 500,
  currency: 'SEK',
  condition: 'Estimated price',
  addedAt: '2026-10-22',
  done: false,
  note: '',
  priceEstimate: {
    low: 45,
    high: 55,
    basis: 'Published range',
    confidence: 'low',
    sources: ['https://pub.example/menu'],
  },
};
type Element = { type: any; props: Record<string, any> };
let activeVisit: unknown;
function component(overrides = {}) {
  const formatted: string[] = [];
  const state: unknown[] = [];
  let index = 0;
  const jsx = (type: any, props: Record<string, any>): Element => ({
    type,
    props,
  });
  const mocks: Record<string, unknown> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react: {
      memo: (component: unknown) => component,
      useMemo: (create: () => unknown) => create(),
      useState: (initial: unknown) => {
        const key = index++;
        if (!(key in state)) state[key] = initial;
        return [
          state[key],
          (value: unknown) => {
            state[key] = value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      Platform: { OS: 'android' },
      Pressable: 'Pressable',
      View: 'View',
    },
    'react-native-sortables': {
      __esModule: true,
      default: { Handle: 'Handle', Touchable: 'Touchable' },
    },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open() {} }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/language': {
      useTranslation: () => ({ t: (value: string) => value, number: String }),
    },
    '@/lib/store': {
      useStore: () => ({
        readonly: true,
        shared: true,
        currentMemberId: 'member',
        groupMembers: [],
        groupRounds: [{ venueId: bar.venueId, status: 'revealed' }],
        ...overrides,
      }),
    },
    '@/lib/tonight': tonight,
    '@/lib/cities': cities,
    '@/lib/currency-context': {
      useCurrency: () => ({
        format: (amount: number, currency: string) => {
          assert.ok(
            cities.isCurrency(currency),
            'Unknown currency must never be guessed or sent to conversion',
          );
          formatted.push(currency);
          return `${amount} ${currency}`;
        },
      }),
    },
    '@/lib/price-estimates': { priceLabel },
    './ui/button': { Button: 'Button' },
    './ui/card': { Card: 'Card' },
    './ui/dropdown-menu': Object.fromEntries(
      ['DropdownMenu', 'DropdownMenuTrigger', 'DropdownMenuContent', 'DropdownMenuItem'].map(
        (name) => [name, name],
      ),
    ),
    './ui/text': { Text: 'Text' },
    './gaute-spot': { useGauteSpot: () => null },
    './price-estimate-note': { PriceEstimateNote: 'PriceEstimateNote' },
    './group-ratings': { GroupRatings: () => null },
    './plan-options': { PlanOptions: 'PlanOptions' },
    './visit-check-in': {
      VisitCheckIn: 'VisitCheckIn',
      useActiveVisit: () => activeVisit,
    },
    './social-intent': { SocialIntent: 'SocialIntent' },
  };
  const module = { exports: {} as { TonightBar: (props: any) => Element } };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      if (name.startsWith('lucide-react-native/icons/'))
        return { __esModule: true, default: 'Icon' };
      assert.ok(name in mocks, `Unexpected TonightBar import: ${name}`);
      return mocks[name];
    },
    module,
    module.exports,
  );
  let lastTree: Element;
  function render(
    record: PlannedBeer,
    presentation: {
      compact?: boolean;
      stage?: string;
      first?: boolean;
      last?: boolean;
      next?: 'lead' | 'quiet';
    } = {},
  ) {
    index = 0;
    const tree = module.exports.TonightBar({
      entry: { bar: record, entries: [record], done: false },
      first: true,
      last: true,
      ...presentation,
    });
    lastTree = tree;
    function text(node: any): string {
      if (node == null || typeof node === 'boolean') return '';
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(text).join(' ');
      if (typeof node.type === 'function') return text(node.type(node.props));
      return text(node.props?.children);
    }
    return text(tree);
  }
  return { render, formatted, tree: () => lastTree };
}
function bootstrap(t: { after: (fn: () => void) => void }) {
  const previous = cities.CITY_IDS.map((id) => cities.CITIES[id]);
  cities.installCatalogueCities({});
  t.after(() => cities.installCatalogueCities({ cities: previous }));
}

test('Tonight renders incoming future-city group items with their explicit currency before metadata arrives', (t) => {
  bootstrap(t);
  const view = component();
  const text = view.render(bar);
  assert.match(text, /Future pub/);
  assert.match(text, /50 SEK/);
  assert.doesNotMatch(text, /Oslo|Future City|NOK/);
  assert.deepEqual(view.formatted, ['SEK']);
});

test('Tonight displays new city metadata on its next context render and retains historical city context after retirement', (t) => {
  bootstrap(t);
  const view = component();
  cities.installCatalogueCities({
    cities: [...Object.values(cities.BOOTSTRAP_CITIES), city],
  });
  const loaded = view.render(bar);
  assert.match(loaded, /Future City/);
  assert.match(loaded, /50 SEK/);
  cities.installCatalogueCities({});
  assert.equal(cities.isCityId(city.id), false);
  const retired = view.render(bar);
  assert.match(retired, /Future pub/);
  assert.match(retired, /Future City/);
  assert.match(retired, /50 SEK/);
  assert.doesNotMatch(retired, /Oslo|NOK/);
});

test('an estimated item without known city metadata or currency remains readable without an invented NOK price', (t) => {
  bootstrap(t);
  const view = component();
  const record = {
    ...bar,
    city: 'tonight-no-currency',
    venueId: 'tonight-no-currency-pub',
    currency: undefined,
  };
  const text = view.render(record);
  assert.match(text, /Future pub/);
  assert.match(text, /50/);
  assert.match(text, /Currency unavailable/);
  assert.doesNotMatch(text, /Oslo|NOK|SEK/);
  assert.deepEqual(view.formatted, []);
});

test('shared stops retain venue access inside the journey panel', () => {
  const view = component();
  const summary = view.render(bar, { compact: true, stage: 'Later' });
  assert.equal(view.tree().type, 'View');
  assert.match(summary, /Future pub/);
  assert.doesNotMatch(summary, /Later|Future City|Estimated price/);
  const row = view.tree().props.children[0];
  const title = row.props.children.find(
    (node: any) => typeof node?.type === 'function' && node.type.name === 'BarTitle',
  );
  assert.equal(title.props.label, 'Details for Future pub');
  assert.equal(typeof title.props.onPress, 'function');
  view.render(bar, { stage: 'Here now' });
  assert.equal(view.tree().type, 'View');
});

test('ratings stay behind one action and their panel opens and closes explicitly', () => {
  const view = component();
  function nodes(node: any): any[] {
    if (Array.isArray(node)) return node.flatMap(nodes);
    return node?.props ? [node, ...nodes(node.props.children)] : [];
  }
  view.render(bar, { stage: 'Here now' });
  let tree = nodes(view.tree());
  assert.ok(!tree.some((node) => node.type === 'PlanOptions'));
  const action = tree.find(
    (node) => node.type === 'Button' && node.props.accessibilityLabel === 'Ratings · ' + bar.venue,
  );
  assert.ok(action);
  action.props.onPress();
  view.render(bar, { stage: 'Here now' });
  tree = nodes(view.tree());
  const panel = tree.find((node) => node.type === 'PlanOptions');
  assert.ok(panel);
  assert.equal(panel.props.title, bar.venue);
  panel.props.close();
  view.render(bar, { stage: 'Here now' });
  assert.ok(!nodes(view.tree()).some((node) => node.type === 'PlanOptions'));
});

test('editable stops open ratings from their overflow menu', () => {
  const view = component({ readonly: false, isGroupAdmin: true });
  view.render(bar, { stage: 'Here now' });
  const rating = nodes(view.tree()).find(
    (x) => x.type === 'DropdownMenuItem' && nodes(x).some((y) => y.props.children === 'Ratings'),
  );
  assert.ok(rating);
  rating.props.onPress();
  view.render(bar, { stage: 'Here now' });
  assert.ok(nodes(view.tree()).some((x) => x.type === 'PlanOptions'));
});

function nodes(node: any): any[] {
  return Array.isArray(node)
    ? node.flatMap(nodes)
    : node?.props
      ? [node, ...nodes(node.props.children)]
      : [];
}
function menu(view: ReturnType<typeof component>, label: string) {
  return nodes(view.tree()).find(
    (x) => x.type === 'DropdownMenuItem' && nodes(x).some((y) => y.props.children === label),
  )!;
}

test('personal heading and arrival are direct; groups keep only their journey arrival', () => {
  for (const shared of [false, true]) {
    const view = component({ readonly: false, shared });
    view.render(bar, { next: 'lead' });
    const arrival = nodes(view.tree()).find((x) => x.type === 'VisitCheckIn');
    assert.equal(Boolean(arrival), !shared);
    if (arrival) assert.equal(arrival.props.primary, true);
    assert.ok(!nodes(view.tree()).some((x) => x.type === 'Checkbox'));
    assert.equal(menu(view, 'Sharing options'), undefined);
    assert.equal(
      nodes(view.tree()).some((x) => x.type === 'SocialIntent'),
      !shared,
    );
  }
});

test('finishing a personal stop changes the plan only and removal requires confirmation', () => {
  const toggled: string[] = [],
    removed: string[] = [];
  const access = {
    readonly: false,
    shared: false,
    toggle: (id: string) => toggled.push(id),
    remove: (id: string) => removed.push(id),
  };
  const view = component(access);
  view.render(bar);
  menu(view, 'Finish stop').props.onPress();
  assert.deepEqual(toggled, [bar.id]);
  menu(view, 'Remove stop').props.onPress();
  assert.deepEqual(removed, []);
  access.readonly = true;
  view.render(bar);
  assert.ok(!nodes(view.tree()).some((x) => x.type === 'PlanOptions'));
  access.readonly = false;
  view.render(bar);
  const confirmation = nodes(view.tree()).find((x) => x.type === 'PlanOptions');
  const remove = nodes(confirmation).find(
    (x) => x.type === 'Button' && x.props.variant === 'destructive',
  );
  remove.props.onPress();
  assert.deepEqual(removed, [bar.id]);
});

test('reorder actions appear only when there is a stop in that direction', () => {
  const moved: unknown[] = [];
  const view = component({
    readonly: false,
    moveBar: (...args: unknown[]) => moved.push(args),
  });
  view.render(bar);
  assert.equal(menu(view, 'Move earlier'), undefined);
  assert.equal(menu(view, 'Move later'), undefined);
  view.render(bar, { first: false, last: false });
  menu(view, 'Move earlier').props.onPress();
  menu(view, 'Move later').props.onPress();
  assert.deepEqual(moved, [
    [bar.venueId, -1],
    [bar.venueId, 1],
  ]);
  assert.equal(menu(view, 'Finish stop'), undefined);
});

test('a personal plan leads with its next stop and turns the stop you are at into the counter', (t) => {
  t.after(() => {
    activeVisit = undefined;
  });
  const view = component({ readonly: false, shared: false });
  let text = view.render(bar);
  assert.doesNotMatch(text, /Up next|Here now|Your beers/);
  assert.ok(
    !nodes(view.tree()).some((x) => x.type === 'VisitCheckIn' || x.type === 'SocialIntent'),
  );
  text = view.render(bar, { next: 'lead' });
  assert.match(text, /Up next/);
  assert.match(text, /Your beers/);
  assert.equal(nodes(view.tree()).find((x) => x.type === 'VisitCheckIn').props.primary, true);
  // While you are at another stop, the next one keeps its actions without leading.
  text = view.render(bar, { next: 'quiet' });
  assert.match(text, /Up next/);
  assert.doesNotMatch(text, /Your beers/);
  assert.equal(nodes(view.tree()).find((x) => x.type === 'VisitCheckIn').props.primary, false);
  activeVisit = { venueId: bar.venueId };
  text = view.render(bar, { next: 'lead' });
  assert.match(text, /Here now/);
  assert.equal(nodes(view.tree()).find((x) => x.type === 'VisitCheckIn').props.status, true);
  assert.ok(!nodes(view.tree()).some((x) => x.type === 'SocialIntent'));
  const more = nodes(view.tree()).find(
    (x) => x.type === 'Button' && x.props.accessibilityLabel === 'One more beer at %{bar}',
  );
  assert.match(more.props.className, /rounded-full/);
});
