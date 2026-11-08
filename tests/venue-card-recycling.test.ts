import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { SurfaceRegistry } from '@gaute/companion-engine';
import { syntheticCatalogue } from './fixtures/catalogue';

// A recycler changes props on the same mounted component, including when its
// geometry is identical. Committed semantics must invalidate old inspections.
test('recycled venue cards invalidate companion inspections after their actions commit', () => {
  const world = new SurfaceRegistry();
  const slots: { deps: unknown[]; label?: string; action?: () => void }[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const useEffect = (effect: () => void, deps: unknown[]) => {
    const previous = slots[cursor];
    slots[cursor++] = { deps };
    if (!previous || deps.some((value, index) => value !== previous.deps[index]))
      effects.push(effect);
  };
  const opened: unknown[] = [];
  const navigation = { open: (href: unknown) => opened.push(href) };
  const model = { plan: [], ready: true, readonly: false, add() {} };
  const mocks: Record<string, any> = {
    react: { useEffect },
    'react/jsx-runtime': {
      jsx: (type: unknown, props: unknown) => ({ type, props }),
      jsxs: (type: unknown, props: unknown) => ({ type, props }),
    },
    'react-native': { View: 'View', Pressable: 'Pressable' },
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    '@/lib/store': { useStore: (select: (state: typeof model) => unknown) => select(model) },
    '@/lib/use-app-navigation': { useAppNavigation: () => navigation },
    '@/lib/language': { useTranslation: () => ({ t: (label: string) => label, number: String }) },
    '@/lib/currency-context': { useCurrency: () => ({ format: String }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/offer-terms': { offerTermsLabel: () => '' },
    '@/lib/cities': { cityForVenue: () => ({ currency: 'NOK' }) },
    '@/lib/domain': { perHalf: () => 60 },
    '@/lib/price-estimates': {
      priceLabel: () => '60 NOK',
      comparisonPriceLabel: () => '60 NOK',
      priceAccessibilityLabel: () => '60 NOK',
    },
    '@gaute/companion-engine/react-native': {
      useCompanionWorldInvalidation: () => world.invalidate,
    },
    './gaute-spot': {
      useGauteSpot: (label: string, action: () => void) => {
        // Surface hooks commit their descriptors in passive effects.
        const index = cursor++;
        const slot = (slots[index] ??= { deps: [] });
        effects.push(() => Object.assign(slot, { label, action }));
        return {};
      },
    },
  };
  const source = readFileSync('src/components/venue-card.tsx', 'utf8');
  for (const match of source.matchAll(/from ['"]([^'"]+)['"]/g))
    mocks[match[1]] ??= new Proxy({}, { get: (_target, key) => String(key) });
  const module = { exports: {} as any };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(source, {
      loader: 'tsx',
      format: 'cjs',
      jsx: 'automatic',
    }).code,
  )((id: string) => mocks[id], module, module.exports);
  const venues = syntheticCatalogue.venues.filter((venue) => venue.offers.length).slice(0, 2);
  assert.equal(venues.length, 2);
  const render = (venue: (typeof venues)[number]) => {
    cursor = 0;
    effects = [];
    module.exports.VenueCard({ venue, offer: venue.offers[0] });
    for (const effect of effects) effect();
  };
  render(venues[0]);
  let inspection: { label?: string; action?: () => void } | undefined = { ...slots[0] };
  const previousVersion = world.getVersion();
  const release = world.subscribe(() => {
    assert.equal(slots[0].label, venues[1].name, 'new semantics commit before invalidation');
    inspection = undefined;
  });
  render(venues[1]);
  assert.equal(inspection, undefined, 'a cached action must not survive reuse');
  assert.ok(world.getVersion() > previousVersion);
  inspection = { ...slots[0] };
  inspection.action?.();
  assert.deepEqual(opened, [{ pathname: '/venue/[id]', params: { id: venues[1].id } }]);
  const committedVersion = world.getVersion();
  render(venues[1]);
  assert.equal(world.getVersion(), committedVersion, 'unchanged cards do not restart roaming');
  release();
});
