import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { offerTermsLabel } from '../src/lib/offer-terms';
import { unsizedPricesForDisplay } from '../src/lib/serving-evidence';
import { VENUE_ACCESS_LABELS } from '../src/lib/venue-access';
import { cityForVenue } from '../src/lib/cities';

function render(file: string, name: string, props: unknown) {
  const code = transformSync(readFileSync('src/components/' + file + '.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'transform',
  }).code;
  const module = { exports: {} as Record<string, (props: unknown) => unknown> };
  const mocks: Record<string, unknown> = {
    'react-native': { View: 'View' },
    './ui/text': { Text: 'Text' },
    './price-source-note': { PriceSourceNote: 'SourceNote' },
    '@/lib/offer-terms': { offerTermsLabel },
    '@/lib/serving-evidence': { unsizedPricesForDisplay },
    '@/lib/venue-access': { VENUE_ACCESS_LABELS },
    '@/lib/cities': { cityForVenue },
    '@/lib/language': { useTranslation: () => ({ t: (s: string) => s, locale: 'en' }) },
    '@/lib/currency-context': { useCurrency: () => ({ format: String }) },
  };
  new Function('require', 'module', 'exports', 'React', code)(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
    {
      createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({
        type,
        props,
        children,
      }),
    },
  );
  function text(node: any): string {
    return node == null
      ? ''
      : Array.isArray(node)
        ? node.map(text).join('')
        : typeof node === 'object'
          ? (node.children || []).map(text).join('')
          : String(node);
  }
  return text(module.exports[name](props));
}

test('detailed price and access views show fixed labels without research prose', () => {
  const narrative = 'Private research narrative about camera metadata and price inference';
  const venue = {
    id: 'synthetic-pub',
    name: 'Example',
    address: 'Example street',
    city: 'oslo',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
    access: {
      type: 'public',
      source: 'https://example.org',
      checkedAt: '2026-11-13',
      notes: narrative,
    },
    unsizedPrices: [
      {
        id: 'quote',
        beer: 'Example beer',
        price: 60,
        condition: 'Draught; ' + narrative,
        sourceKind: 'menu',
        source: 'https://example.org/menu',
        checkedAt: '2026-11-13',
      },
    ],
  };
  const access = render('venue-access-note', 'VenueAccessNote', { venue, details: true });
  assert.equal(access, 'Open to the public');
  const price = render('unsized-prices', 'UnsizedPrices', { venue, details: true });
  assert.ok(price.includes('Draught'));
  assert.ok(price.includes('Serving size not published'));
  assert.ok(!price.includes(narrative));
});
