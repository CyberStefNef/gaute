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
const mocks: Record<string, unknown> = {
  '@/lib/currency-context': {
    useCurrency: () => ({ format: (value: number, currency: string) => `${value} ${currency}` }),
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
