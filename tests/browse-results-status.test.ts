import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const jsx = (type: unknown, props: any) => ({ type, props });
function load(file: string, mocks: Record<string, unknown>) {
  const module = { exports: {} as any };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(file, 'utf8'), {
      loader: 'tsx',
      jsx: 'automatic',
      format: 'cjs',
    }).code,
  )(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
  );
  return module.exports;
}
function nodes(node: any): any[] {
  if (node == null || typeof node === 'boolean') return [];
  if (Array.isArray(node)) return node.flatMap(nodes);
  return [node, ...nodes(node.props?.children)];
}
const statusMocks = {
  'react/jsx-runtime': { jsx, jsxs: jsx },
  'react-native': { View: 'View', ActivityIndicator: 'Spinner' },
  '@/lib/appearance': { useAppTheme: () => ({ colors: { primary: 'purple' } }) },
  '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
  './screen': { EmptyState: 'EmptyState' },
  './ui/button': { Button: 'Button' },
  './ui/text': { Text: 'Text' },
};
const { BrowseResultsStatus } = load('src/components/browse-results-status.tsx', statusMocks);

test('catalogue arrival stays loading until the background projection finishes, without blocking map input', () => {
  let reset = 0;
  const props = {
    catalogueLoaded: true,
    fetching: false,
    updating: true,
    failed: false,
    compact: true,
    onRetry() {},
    onReset() {
      reset++;
    },
  };
  const preparing = BrowseResultsStatus(props);
  assert.ok(nodes(preparing).includes('Loading prices…'));
  assert.ok(!nodes(preparing).includes('No matching places or beers'));
  assert.equal(preparing.props.pointerEvents, 'none');
  assert.equal(nodes(preparing).find((n) => n.type === 'Spinner').props.size, 'small');
  assert.equal(nodes(preparing).filter((n) => n.type === 'EmptyState').length, 0);
  const empty = nodes(BrowseResultsStatus({ ...props, updating: false }));
  assert.ok(empty.includes('No matching places or beers'));
  empty.find((n) => n.type === 'Button').props.onPress();
  assert.equal(reset, 1);
});

test('network loading and failed result preparation never appear as a successful empty search', () => {
  let retries = 0;
  const props = {
    catalogueLoaded: false,
    fetching: true,
    updating: false,
    failed: false,
    compact: true,
    onRetry() {
      retries++;
    },
    onReset() {
      throw Error('An error must not reset user filters');
    },
  };
  assert.ok(nodes(BrowseResultsStatus(props)).includes('Loading prices…'));
  const failed = nodes(
    BrowseResultsStatus({ ...props, catalogueLoaded: true, fetching: false, failed: true }),
  );
  assert.ok(failed.includes('Prices couldn’t load'));
  assert.ok(!failed.includes('No matching places or beers'));
  failed.find((n) => n.type === 'Button').props.onPress();
  assert.equal(retries, 1);
});

test('an empty search over some cities offers Retry instead of claiming there is no match', () => {
  let retries = 0,
    resets = 0;
  const props = {
    catalogueLoaded: true,
    fetching: false,
    updating: false,
    failed: false,
    incomplete: true,
    compact: true,
    onRetry() {
      retries++;
    },
    onReset() {
      resets++;
    },
  };
  const partial = nodes(BrowseResultsStatus(props));
  assert.ok(partial.includes('Some cities’ prices couldn’t load'));
  assert.ok(!partial.includes('No matching places or beers'));
  assert.ok(!partial.includes('Loading prices…'), 'no spinner when nothing is loading');
  const buttons = partial.filter((n) => n.type === 'Button');
  assert.equal(buttons.length, 2);
  for (const button of buttons) button.props.onPress();
  assert.deepEqual([retries, resets], [1, 1]);
  // Offline, Retry would only wait for the network; say so and keep Reset.
  const offline = BrowseResultsStatus({ ...props, compact: false, offline: true });
  assert.equal(offline.props.title, 'Some cities’ prices couldn’t load');
  assert.equal(
    offline.props.description,
    'You’re offline. The other cities load when you reconnect.',
  );
  assert.equal(nodes(offline).filter((n) => n.type === 'Button').length, 1);
  // Other cities still loading stays a loading state.
  assert.ok(nodes(BrowseResultsStatus({ ...props, updating: true })).includes('Loading prices…'));
});

test('the actual map screen wires pending/error results to a compact non-scrolling notice and removes it when rows arrive', () => {
  let retries = 0,
    refreshes = 0;
  let clusterContentHeight: number | undefined;
  const model: any = {
    t: (value: string) => value,
    colors: {},
    catalogue: { fetchedAt: '2026-10-23', venues: [] },
    city: 'oslo',
    ready: true,
    refreshing: false,
    filters: {},
    query: '',
    results: [],
    resultsUpdating: true,
    retryResults: () => retries++,
    refresh: () => refreshes++,
    points: [],
    unpricedVenues: [],
    clusterVenues: [],
    clusterMatches: [],
    startup: {},
  };
  const mocks: Record<string, any> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    '../../assets/icon.png': 1,
    react: {
      useState: () => [clusterContentHeight, (height: number) => (clusterContentHeight = height)],
      useRef: () => ({ current: null }),
      memo: (component: unknown) => component,
      Suspense: 'Suspense',
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', ScrollView: 'ScrollView', ActivityIndicator: 'Spinner' },
    'react-native-reanimated': {
      __esModule: true,
      createAnimatedComponent: () => 'List',
      useAnimatedRef: () => ({}),
    },
    '@shopify/flash-list': { FlashList: 'NativeList' },
    '@gaute/companion-engine/react-native': {
      CompanionSurfaceScope: 'Scope',
      CompanionScrollProvider: 'ScrollProvider',
      useCompanionScroll: () => ({}),
    },
    'expo-router': { useLocalSearchParams: () => ({}), useRouter: () => ({ setParams() {} }) },
    '@/lib/browse-context': { useBrowse: (select: (state: any) => any) => select(model) },
    '@/lib/store': { useStore: () => model },
    '@/lib/catalogue-provider': {
      useCatalogueData: () => model.catalogue,
      useCatalogueStatus: () => model,
    },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/currency-context': { useCurrency: () => ({ format: String }) },
    '@/lib/language': { useTranslation: () => ({ t: model.t, number: String }) },
    '@/lib/gaute-context': { useGaute: () => ({}) },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({}) },
    '@/lib/web-attributes': { webAttributes: () => ({}) },
    '@/lib/copy': { needsSyncNotice: () => false },
    './browse-results-status': { BrowseResultsStatus },
    './use-tour-target': { useTourTarget() {} },
    './lazy-feature': {
      retryableLazy: () => Object.assign(() => null, { reset() {} }),
      LazyFeatureBoundary: 'LazyFeatureBoundary',
    },
  };
  const source = readFileSync('src/components/browse-screen.tsx', 'utf8');
  for (const match of source.matchAll(/from ['"]([^'"]+)['"]/g))
    mocks[match[1]] ??= new Proxy({}, { get: (_target, key) => String(key) });
  const { BrowseScreen } = load('src/components/browse-screen.tsx', mocks);
  const render = () => {
    const root = nodes(BrowseScreen({ tab: 'map' }));
    const content = root.find((node) => node.type?.name === 'MapBrowseContent');
    return nodes(content.type(content.props));
  };
  let tree = render();
  let status = tree.find((n) => n.type === BrowseResultsStatus);
  assert.equal(status.props.compact, true);
  assert.equal(status.props.updating, true);
  assert.equal(tree.filter((n) => n.type === 'ScrollView').length, 0);
  model.resultsUpdating = false;
  model.resultsError = new Error('Projection failed');
  status = render().find((n) => n.type === BrowseResultsStatus);
  assert.equal(status.props.failed, true);
  status.props.onRetry();
  assert.equal(retries, 1);
  assert.equal(refreshes, 0, 'A projection retry uses the already downloaded catalogue');
  model.results = [{ venue: { id: 'oslo-bar' } }];
  assert.equal(render().filter((n) => n.type === BrowseResultsStatus).length, 0);

  // Only the map canvas reconnects effects; list viewports retain their lifetimes.
  model.clusterVenues = [{ id: 'oslo-bar' }];
  model.clusterMatches = model.clusterVenues;
  tree = render();
  const boundary = tree.find((node) => node.type === 'TabActivity');
  assert.ok(boundary);
  const suspended = nodes(boundary.props.children);
  assert.deepEqual(
    suspended.map((node) => node.type?.name),
    ['MapCanvas'],
  );
  assert.equal(suspended.filter((node) => node.type === 'NativeList').length, 0);
  assert.equal(tree.find((node) => node.type === 'NativeList').props.data, model.clusterMatches);

  model.results = Array.from({ length: 40 }, (_, index) => ({ venue: { id: String(index) } }));
  const pricesRoot = nodes(BrowseScreen({ tab: 'list' }));
  const prices = pricesRoot.find((node) => node.type?.name === 'PricesBrowseContent');
  const pricesTree = nodes(prices.type(prices.props));
  assert.equal(pricesTree.filter((node) => node.type === 'TabActivity').length, 0);
  const list = pricesTree.find((node) => node.type === 'List');
  assert.equal(list.props.data, model.results);
  assert.deepEqual(list.props.maintainVisibleContentPosition, { disabled: true });
  assert.equal(list.props.keyExtractor(model.results[30]), '30');
  assert.equal(list.props.getItemType(model.results[0]), 'unpriced');
  assert.equal(list.props.getItemType({ ...model.results[0], offer: {} }), 'priced');
  for (const prop of [
    'initialNumToRender',
    'maxToRenderPerBatch',
    'windowSize',
    'estimatedItemSize',
  ])
    assert.equal(list.props[prop], undefined, `${prop} must remain owned by FlashList v2`);
  const cluster = tree.find((node) => node.type === 'NativeList');
  assert.deepEqual(cluster.props.maintainVisibleContentPosition, { disabled: true });
  assert.equal(cluster.props.keyExtractor({ id: 'cluster-bar' }), 'cluster-bar');
  for (const height of [176.2, 88, 3000, 44]) {
    cluster.props.onContentSizeChange(320, height);
    const resized = render();
    const panel = resized.find((node) => node.props?.style?.maxHeight === '55%');
    assert.ok(panel, 'the panel stays capped to the available map area');
    assert.equal(
      panel.props.style.height,
      undefined,
      'short lists must not have a fixed panel height',
    );
    const list = resized.find((node) => node.type === 'NativeList');
    assert.equal(list.props.style.height, Math.ceil(height));
    assert.equal(
      list.props.style.flexGrow,
      0,
      'do not stretch below short results or the empty state',
    );
    assert.equal(
      list.props.style.flexShrink,
      1,
      'long lists shrink into the capped panel and scroll',
    );
  }
  cluster.props.onContentSizeChange(320, 0);
  assert.equal(
    render().find((node) => node.type === 'NativeList').props.style.height,
    44,
    'a preliminary zero-size measurement must not collapse the list before rows can be measured',
  );
  assert.equal(list.props.contentContainerStyle.gap, undefined);
  assert.equal(list.props.renderItem({ item: model.results[0] }).props.className, 'pb-3');
});
