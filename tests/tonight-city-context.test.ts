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
function component() {
  const formatted: string[] = [];
  const state: unknown[] = [];
  let index = 0;
  const jsx = (type: any, props: Record<string, any>): Element => ({ type, props });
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
    'react-native': { Platform: { OS: 'android' }, Pressable: 'Pressable', View: 'View' },
    'react-native-sortables': {
      __esModule: true,
      default: { Handle: 'Handle', Touchable: 'Touchable' },
    },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open() {} }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value, number: String }) },
    '@/lib/store': {
      useStore: () => ({
        readonly: true,
        shared: true,
        currentMemberId: 'member',
        groupMembers: [],
        groupRounds: [{ venueId: bar.venueId, status: 'revealed' }],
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
    './ui/checkbox': { Checkbox: 'Checkbox' },
    './ui/text': { Text: 'Text' },
    './gaute-spot': { useGauteSpot: () => null },
    './price-estimate-note': { PriceEstimateNote: 'PriceEstimateNote' },
    './group-ratings': { GroupRatings: () => null },
    './plan-options': { PlanOptions: 'PlanOptions' },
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
  function render(record: PlannedBeer, presentation: { compact?: boolean; stage?: string } = {}) {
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
  cities.installCatalogueCities({ cities: [...Object.values(cities.BOOTSTRAP_CITIES), city] });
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

test('later shared stops use a simple row while the current stop retains its card and venue access', () => {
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
  assert.equal(view.tree().type, 'Card');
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
