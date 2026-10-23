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
  const jsx = (type: any, props: Record<string, any>): Element => ({ type, props });
  const mocks: Record<string, unknown> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react: { useState: (value: unknown) => [value, () => {}] },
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
  function render(record: PlannedBeer) {
    const tree = module.exports.TonightBar({
      entry: { bar: record, entries: [record], done: false },
      first: true,
      last: true,
    });
    function text(node: any): string {
      if (node == null || typeof node === 'boolean') return '';
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(text).join(' ');
      if (typeof node.type === 'function') return text(node.type(node.props));
      return text(node.props?.children);
    }
    return text(tree);
  }
  return { render, formatted };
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
