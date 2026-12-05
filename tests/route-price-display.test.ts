import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { routeEndsAtStops } from '../src/lib/routes';

const react = {
  createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({
    type,
    props,
    children,
  }),
};
function text(node: any): string {
  if (node == null) return '';
  if (Array.isArray(node)) return node.map(text).join('');
  return typeof node === 'object' ? text(node.children) : String(node);
}
let personalCurrency: string | undefined;
const mocks: Record<string, unknown> = {
  '@/lib/currency-context': {
    // A selected personal currency converts every amount; otherwise prices stay local.
    useCurrency: () => ({
      format: (value: number, currency: string) =>
        personalCurrency ? `${value * 10} ${personalCurrency}` : `${value} ${currency}`,
    }),
  },
  '@/lib/language': { useTranslation: () => ({ t: (value: string) => value, number: String }) },
  '@/lib/offer-terms': { offerTermsLabel: () => '' },
  '@/lib/domain': { perHalf: (offer: { price: number }) => offer.price },
  '@/lib/routes': { routeEndsAtStops },
  '@/lib/price-estimates': { isEstimatedPrice: () => false },
  './price-estimate-note': { PriceEstimateNote: 'Note' },
  './venue-access-note': { VenueAccessNote: 'Access' },
  '@/components/ui/button': { Button: 'Button' },
  '@/components/ui/card': { Card: 'Card' },
  '@/components/ui/icon': { Icon: 'Icon' },
  'lucide-react-native/icons/x': 'X',
  '@/components/ui/separator': { Separator: 'Separator' },
  '@/components/ui/text': { Text: 'Text' },
  'react-native': { Pressable: 'Pressable', View: 'View' },
};
const module = { exports: {} as any };
new Function(
  'require',
  'module',
  'exports',
  'React',
  transformSync(readFileSync('src/components/route-itinerary.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'transform',
  }).code,
)(
  (id: string) => {
    assert.ok(id in mocks, id);
    return mocks[id];
  },
  module,
  module.exports,
  react,
);
const summary = (offers: object[], currency?: string) =>
  text(
    module.exports.RouteSummary({
      currency,
      plan: {
        walk: { distance: 1000, duration: 600 },
        direct: { duration: 600 },
        requestedStops: offers.length,
        stops: offers.map((offer) => ({ offer })),
      },
    }),
  );

test('route totals keep explicit offer currencies separate despite a city default', () => {
  const output = summary(
    [
      { price: 50, currency: 'SEK' },
      { price: 60, currency: 'NOK' },
      { price: 20, currency: 'SEK' },
    ],
    'DKK',
  );
  assert.ok(output.includes('70 SEK + 60 NOK'));
  assert.ok(!output.includes('130 DKK'));
});
test('saved route amounts without city metadata do not invent a currency', () => {
  assert.ok(summary([{ price: 50 }]).includes('50 Currency unavailable'));
  assert.ok(summary([], 'SEK').includes('0 SEK'));
});
test('bar-to-bar suggestions show prices and totals in the selected currency', () => {
  const stops = ['a', 'b'].map((id, i) => ({
    venue: { id, name: 'Bar ' + id },
    offer: { id: 'offer-' + id, beer: 'Lager', ml: 400, price: 50 + i * 10, currency: 'NOK' },
  }));
  const plan = {
    start: { id: 'venue-a' },
    end: { id: 'venue-b' },
    walk: { distance: 1000, duration: 600 },
    direct: { duration: 600 },
    maxExtraSeconds: 0,
    requestedStops: 2,
    stops,
  };
  personalCurrency = 'EUR';
  try {
    assert.ok(text(module.exports.RouteSummary({ plan, currency: 'NOK' })).includes('1100 EUR'));
    const itinerary = text(
      module.exports.RouteItinerary({ plan, currency: 'NOK', onDismiss() {}, onStop() {} }),
    );
    assert.ok(itinerary.includes('500 EUR') && itinerary.includes('600 EUR'), itinerary);
    assert.ok(!itinerary.includes('NOK'), itinerary);
  } finally {
    personalCurrency = undefined;
  }
});
test('a bar-to-bar itinerary keeps its layout while a dismissed first stop is hidden', () => {
  const stops = ['b', 'c'].map((id) => ({
    venue: { id, name: 'Bar ' + id },
    offer: { id: 'offer-' + id, beer: 'Lager', ml: 400, price: 50, currency: 'NOK' },
  }));
  // The full plan started at the dismissed bar "a"; only its remaining stops are shown.
  const visible = {
    start: { id: 'venue-a', name: 'Bar a' },
    end: { id: 'venue-c', name: 'Bar c' },
    walk: { distance: 1000, duration: 600 },
    direct: { duration: 600 },
    maxExtraSeconds: 0,
    requestedStops: 3,
    stops,
  };
  const itinerary = text(
    module.exports.RouteItinerary({
      plan: visible,
      barToBar: true,
      currency: 'NOK',
      onDismiss() {},
      onStop() {},
    }),
  );
  assert.ok(!itinerary.includes('/ 0.5 L'), itinerary);
  assert.ok(!itinerary.includes('Pay'), itinerary);
});
test('a long stop name wraps to two lines while its price and dismiss cross stay beside it', () => {
  const name = 'The Exceptionally Long Synthetic Harbour Brewery and Taproom at the Fjord';
  const plan = {
    start: { id: 'venue-a' },
    end: { id: 'venue-a' },
    walk: { distance: 100, duration: 60 },
    direct: { duration: 60 },
    maxExtraSeconds: 0,
    requestedStops: 1,
    stops: [
      {
        venue: { id: 'a', name },
        offer: { id: 'offer-a', beer: 'Lager', ml: 500, price: 1250, currency: 'NOK' },
      },
    ],
  };
  const all = (node: any): any[] =>
    node && typeof node === 'object'
      ? Array.isArray(node)
        ? node.flatMap(all)
        : [node, ...all(node.children)]
      : [];
  const nodes = all(
    module.exports.RouteItinerary({ plan, barToBar: true, onDismiss() {}, onStop() {} }),
  );
  const nameText = nodes.find((node) => node.type === 'Text' && text(node) === name);
  assert.equal(nameText.props.numberOfLines, 2);
  const priceText = nodes.find((node) => node.type === 'Text' && text(node) === '1250 NOK');
  assert.equal(priceText.props.numberOfLines, 1);
  // Price and the dismiss cross share the right-hand side, outside the stop's press target.
  const side = nodes.find(
    (node) =>
      node.type === 'View' &&
      node.props?.className?.includes('shrink-0 flex-row') &&
      node.children.some((child: any) => child?.type === 'Button'),
  );
  assert.ok(side && text(side).includes('1250 NOK'));
  const dismiss = side.children.find((child: any) => child?.type === 'Button');
  assert.equal(dismiss.props.accessibilityLabel, 'Dismiss %{name} and replan route');
  // The stop row says the bar, the beer and the price; the address is on the bar's page.
  assert.ok(!nodes.some((node) => node.type === 'Text' && text(node) === 'Dismiss'));
});
