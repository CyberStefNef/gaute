import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { transformSync } from 'esbuild';
import { createAppStore } from '../src/lib/app-state';
import { lifecycleHarness } from './lifecycle-boundary-fixture';
import { inviteUrl, SHARED_BASE_URL } from '../src/lib/shared-protocol';
import { LocalUsage, usageSummary, type LocalUsageData } from '../src/lib/local-usage-policy';

const requireActual = createRequire(import.meta.url);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};
// Bound by time, not turns: timers inside storage mocks need more turns when
// the whole suite runs in parallel and the machine is busy.
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!predicate() && Date.now() < deadline) await settle();
  assert.equal(predicate(), true, 'Expected asynchronous operation to settle');
}
function memory(initial: Record<string, unknown> = {}) {
  const values = structuredClone(initial);
  let failedKey: string | undefined;
  let held: { key: string; enter: () => void; wait: Promise<void> } | undefined;
  return {
    values,
    fail(key: string) {
      failedKey = key;
    },
    hold(key: string) {
      let enter!: () => void;
      let release!: () => void;
      const entered = new Promise<void>((done) => {
        enter = done;
      });
      const wait = new Promise<void>((done) => {
        release = done;
      });
      held = { key, enter, wait };
      return { entered, release };
    },
    readState: async (key: string) => structuredClone(values[key] ?? null),
    writeState: async (key: string, value: unknown) => {
      if (failedKey === key) {
        failedKey = undefined;
        throw Error('Injected disk full');
      }
      if (held?.key === key) {
        const pause = held;
        held = undefined;
        pause.enter();
        await pause.wait;
      }
      values[key] = structuredClone(value);
    },
  };
}
/** Runs actual provider/hook effects and successive renders; platform/storage I/O are injected. */
function mount(
  file: string,
  entry: string,
  storage: ReturnType<typeof memory>,
  overrides: Record<string, unknown> = {},
  args: unknown = { children: null },
) {
  const hooks: any[] = [];
  let index = 0;
  let live = true;
  let scheduled = false;
  let effects: (() => void)[] = [];
  let value: any;
  const contexts = new Map<any, unknown>();
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const schedule = () => {
    if (!live || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (live) render();
    });
  };
  const react = {
    createContext(initial: unknown) {
      const context = { Provider: Symbol('Provider') };
      contexts.set(context, initial);
      return context;
    },
    useContext: (context: unknown) => contexts.get(context),
    useState(initial: any) {
      const slot = index++;
      hooks[slot] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [
        hooks[slot].value,
        (next: any) => {
          const result = typeof next === 'function' ? next(hooks[slot].value) : next;
          if (!Object.is(result, hooks[slot].value)) {
            hooks[slot].value = result;
            schedule();
          }
        },
      ];
    },
    useRef(initial: unknown) {
      const slot = index++;
      return (hooks[slot] ??= { current: initial });
    },
    useMemo(make: () => unknown, deps: unknown[]) {
      const slot = index++;
      if (!same(hooks[slot]?.deps, deps)) hooks[slot] = { value: make(), deps };
      return hooks[slot].value;
    },
    useCallback(fn: unknown, deps: unknown[]) {
      return react.useMemo(() => fn, deps);
    },
    useEffect(effect: () => unknown, deps: unknown[]) {
      const slot = index++;
      if (!same(hooks[slot]?.deps, deps))
        effects.push(() => {
          hooks[slot]?.cleanup?.();
          hooks[slot] = { deps, cleanup: effect() };
        });
    },
  };
  const mocks: Record<string, unknown> = {
    react,
    'react/jsx-runtime': {
      jsx(type: unknown, props: any) {
        if ([...contexts.keys()].some((context) => context.Provider === type)) value = props.value;
        return null;
      },
      jsxs() {
        return null;
      },
    },
    './web-preference': {
      webPreference: (_key: string, _parse: unknown, fallback: unknown) => fallback,
    },
    'react-native': {
      Platform: { OS: 'android' },
      View: 'View',
      Linking: {},
      AppState: { addEventListener: () => ({ remove() {} }) },
    },
    './storage': storage,
    '@/lib/storage': storage,
    'expo-localization': { useLocales: () => [{ regionCode: 'SE', currencyCode: 'SEK' }] },
    './language': { useTranslation: () => ({ number: String }) },
    '@/lib/language': { useTranslation: () => ({ t: (v: string) => v }) },
    uniwind: { useUniwind: () => ({ theme: 'light' }), Uniwind: { setTheme() {} } },
    'expo-system-ui': { setBackgroundColorAsync: async () => {} },
    'expo-router': { usePathname: () => '/' },
    '@/components/ui/text': { Text: 'Text' },
    '@/components/ui/button': { Button: 'Button' },
    ...overrides,
  };
  const mod = { exports: {} as any };
  const code = transformSync(readFileSync(file, 'utf8'), {
    loader: file.endsWith('tsx') ? 'tsx' : 'ts',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  new Function('require', 'module', 'exports', 'fetch', code)(
    (name: string) => {
      if (name in mocks) return mocks[name];
      assert.ok(name.startsWith('.'), `Unexpected production import ${name}`);
      return requireActual(path.resolve(path.dirname(file), name));
    },
    mod,
    mod.exports,
    overrides.$fetch ??
      (async () => {
        throw Error('Network disabled in provider fixture');
      }),
  );
  function render() {
    index = 0;
    effects = [];
    const result = mod.exports[entry](args);
    if (result && typeof result === 'object') value = result;
    for (const effect of effects) effect();
  }
  render();
  return {
    get value() {
      return value;
    },
    close() {
      live = false;
      for (const hook of hooks) hook?.cleanup?.();
    },
  };
}

for (const scenario of [
  {
    action: 'profile.saveName',
    file: 'src/lib/profile.tsx',
    entry: 'ProfileProvider',
    key: 'profile',
    initial: { version: 1, displayName: 'Old' },
    next: { version: 1, displayName: 'New Name' },
    run: (v: any) => v.saveName('  New   Name '),
    current: (v: any) => v.profile,
    rejects: true,
  },
  {
    action: 'profile.clear',
    file: 'src/lib/profile.tsx',
    entry: 'ProfileProvider',
    key: 'profile',
    initial: { version: 1, displayName: 'Old' },
    next: { version: 1, displayName: '' },
    run: (v: any) => v.clearProfile(),
    current: (v: any) => v.profile,
    rejects: true,
  },
  {
    action: 'visibility.restrictedVenues',
    file: 'src/lib/use-venue-visibility.ts',
    entry: 'useVenueVisibility',
    key: 'show-restricted-venues',
    initial: false,
    next: true,
    run: (v: any) => v.setShowRestrictedVenues(true),
    current: (v: any) => v.showRestrictedVenues,
  },
  {
    action: 'language.choose',
    file: 'src/lib/language.tsx',
    entry: 'LanguageProvider',
    key: 'language',
    initial: 'en',
    next: 'nb',
    run: (v: any) => v.setPreference('nb'),
    current: (v: any) => v.preference,
  },
  {
    action: 'appearance.choose',
    file: 'src/lib/appearance.tsx',
    entry: 'AppearanceProvider',
    key: 'appearance',
    initial: 'light',
    next: 'dark',
    run: (v: any) => v.setPreference('dark'),
    current: (v: any) => v.preference,
  },
  {
    action: 'currency.choose',
    file: 'src/lib/currency-context.tsx',
    entry: 'CurrencyProvider',
    key: 'currency',
    initial: { mode: 'local' },
    next: { mode: 'personal', currency: 'SEK' },
    run: (v: any) => v.setPreference({ mode: 'personal', currency: 'SEK' }),
    current: (v: any) => v.preference,
  },
]) {
  test(`local lifecycle ${scenario.action}: failed persistence preserves disk and explicit retry survives restart`, async () => {
    const storage = memory({ [scenario.key]: scenario.initial });
    let provider = mount(scenario.file, scenario.entry, storage);
    try {
      await settle();
      storage.fail(scenario.key);
      if (scenario.rejects)
        await assert.rejects(() => scenario.run(provider.value), /saved|disk full/);
      else scenario.run(provider.value);
      await settle();
      assert.deepEqual(storage.values[scenario.key], scenario.initial);
      await scenario.run(provider.value);
      await settle();
      assert.deepEqual(storage.values[scenario.key], scenario.next);
      assert.deepEqual(scenario.current(provider.value), scenario.next);
      provider.close();
      provider = mount(scenario.file, scenario.entry, storage);
      await settle();
      assert.deepEqual(scenario.current(provider.value), scenario.next);
    } finally {
      provider.close();
    }
  });
}

for (const choice of ['accepted', 'declined'] as const) {
  test(`local lifecycle analytics.consent.${choice}: save failure keeps collection off and retry restores the saved choice`, async () => {
    const { CONSENT_KEY, NOTICE_VERSION } = requireActual('../src/lib/analytics-policy.ts');
    const originalGrant =
      choice === 'declined'
        ? { version: NOTICE_VERSION, choice: 'accepted', updatedAt: Date.now() }
        : undefined;
    const storage = memory(originalGrant ? { [CONSENT_KEY]: originalGrant } : {});
    const key = process.env.EXPO_PUBLIC_POSTHOG_KEY;
    const enabled = process.env.EXPO_PUBLIC_POSTHOG_ENABLED;
    process.env.EXPO_PUBLIC_POSTHOG_KEY = 'phc_test';
    process.env.EXPO_PUBLIC_POSTHOG_ENABLED = 'true';
    let starts = 0;
    const grants: (() => boolean)[] = [];
    const clients = {
      createAnalyticsClient: async (_key: string, allowed: () => boolean) => {
        grants.push(allowed);
        starts++;
        return { screen() {}, feature() {}, stop() {} };
      },
    };
    const create = () =>
      mount('src/lib/analytics.tsx', 'AnalyticsProvider', storage, {
        './analytics-client': clients,
      });
    let provider = create();
    try {
      await settle();
      assert.equal(provider.value.configured, true);
      assert.equal(starts, choice === 'declined' ? 1 : 0);
      storage.fail(CONSENT_KEY);
      await provider.value.choose(choice);
      await settle();
      assert.equal(starts, choice === 'declined' ? 1 : 0);
      assert.equal(
        grants.some((allowed) => allowed()),
        false,
      );
      assert.equal(provider.value.consent, null);
      assert.match(provider.value.error, /could not be saved/);
      assert.deepEqual(storage.values[CONSENT_KEY], originalGrant);
      await provider.value.choose(choice);
      await settle();
      assert.equal(provider.value.consent.choice, choice);
      assert.equal(starts, 1);
      provider.close();
      provider = create();
      await settle();
      assert.equal(provider.value.consent.choice, choice);
      assert.equal(starts, choice === 'accepted' ? 2 : 1);
    } finally {
      provider.close();
      if (key === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
      else process.env.EXPO_PUBLIC_POSTHOG_KEY = key;
      if (enabled === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_ENABLED;
      else process.env.EXPO_PUBLIC_POSTHOG_ENABLED = enabled;
    }
  });
}

for (const action of ['enable', 'disable', 'record', 'clear'] as const) {
  test(`local lifecycle localUsage.${action}: failed write stops counting and explicit recovery survives restart`, async () => {
    const now = Date.parse('2026-10-30T12:00:00Z');
    let saved: LocalUsageData = {
      version: 1,
      enabled: action !== 'enable',
      days: [{ day: '2026-10-30', counts: { beer_added: 3 } }],
    };
    let fail = false;
    const storage = {
      read: async () => structuredClone(saved),
      write: async (value: LocalUsageData) => {
        if (fail) {
          fail = false;
          throw Error('Injected disk full');
        }
        saved = structuredClone(value);
      },
    };
    const usage = new LocalUsage(storage, () => now);
    await usage.load();
    const original = structuredClone(saved);
    fail = true;
    if (action === 'record') {
      usage.record('beer_added');
      await settle();
    } else if (action === 'clear') await usage.clear();
    else await usage.setEnabled(action === 'enable');
    assert.deepEqual(saved, original);
    assert.equal(usage.snapshot().enabled, false);
    assert.match(usage.snapshot().error, /Could not save/);
    usage.record('route_started');
    assert.equal(usageSummary(usage.snapshot()).route_started, undefined);
    if (action === 'clear') await usage.clear();
    else if (action === 'record') {
      await usage.setEnabled(true);
      usage.record('route_started');
      await settle();
    } else await usage.setEnabled(action === 'enable');
    const restored = new LocalUsage(storage, () => now);
    await restored.load();
    assert.equal(restored.snapshot().enabled, action === 'enable' || action === 'record');
    if (action === 'clear') assert.deepEqual(restored.snapshot().days, []);
    if (action === 'record') assert.equal(usageSummary(restored.snapshot()).route_started, 1);
    assert.equal(restored.snapshot().error, '');
  });
}

test('local lifecycle currency.rates.refresh: failed cache write preserves offline rates and restart retries the remote reference', async () => {
  const { BUNDLED_RATES } = requireActual('../src/lib/currency.ts');
  const stale = { ...BUNDLED_RATES, fetchedAt: Date.now() - 2 * 86400000 };
  const storage = memory({
    currency: { mode: 'personal', currency: 'SEK' },
    'exchange-rates': stale,
  });
  let requests = 0;
  const rows = ['SEK', 'NOK', 'DKK', 'GBP', 'USD'].map((quote, i) => ({
    base: 'EUR',
    quote,
    rate: 10 + i,
    date: new Date().toISOString().slice(0, 10),
  }));
  const create = () =>
    mount('src/lib/currency-context.tsx', 'CurrencyProvider', storage, {
      $fetch: async () => {
        requests++;
        return Response.json(rows);
      },
    });
  storage.fail('exchange-rates');
  let provider = create();
  try {
    await settle();
    assert.equal(requests, 1);
    assert.equal(provider.value.rates.rates.SEK, 10);
    assert.deepEqual(storage.values['exchange-rates'], stale);
    provider.close();
    provider = create();
    await settle();
    assert.equal(requests, 2);
    assert.equal(provider.value.rates.rates.SEK, 10);
    assert.ok(
      (storage.values['exchange-rates'] as { fetchedAt: number }).fetchedAt > stale.fetchedAt,
    );
    const saved = structuredClone(storage.values['exchange-rates']);
    provider.close();
    provider = create();
    await settle();
    assert.equal(requests, 2);
    assert.deepEqual(provider.value.rates, saved);
  } finally {
    provider.close();
  }
});

test('local lifecycle browse.map.viewport: a failed write keeps the old view and the next explicit gesture persists through restart', async () => {
  const { CITIES } = requireActual('../src/lib/cities.ts');
  const old = { ...CITIES.oslo.center, zoom: 14 };
  const next = { ...CITIES.gothenburg.center, zoom: 15 };
  const storage = memory({ 'map-view': old });
  const props = { automatic: true, setCity() {}, setFocus() {}, setPosition() {} };
  const create = () =>
    mount(
      'src/lib/use-map-startup.ts',
      'useMapStartup',
      storage,
      {
        './location': { getPositionIfGranted: async () => null },
        './use-cities-revision': { useCitiesRevision: () => 0 },
      },
      props,
    );
  let provider = create();
  try {
    await settle();
    storage.fail('map-view');
    provider.value.interact();
    provider.value.rememberView(next);
    await settle();
    assert.deepEqual(storage.values['map-view'], old);
    provider.value.rememberView(next);
    await settle();
    assert.deepEqual(storage.values['map-view'], next);
    provider.close();
    provider = create();
    await settle();
    assert.deepEqual(provider.value.initialView, next);
  } finally {
    provider.close();
  }
});

test('local lifecycle notifications.promptDecision: failed dismissal saves no consent and a fresh mount can retry and retain the dismissal', async () => {
  const storage = memory();
  const alerts: { onPress: () => void }[][] = [];
  const state = {
    ready: true,
    shared: true,
    readonly: false,
    pendingPushRegistration: false,
    pushEnabled: false,
    currentMemberId: 'host',
    enablePush: async () => {
      throw Error('Must not enable from dismissal');
    },
  };
  const overrides = {
    'zustand/react/shallow': { useShallow: (selector: unknown) => selector },
    '@/lib/store': { useStore: (selector: (value: unknown) => unknown) => selector(state) },
    '@/lib/notifications': {
      supportsPush: true,
      pushToken: async () => {
        throw Error('Must not request from dismissal');
      },
    },
    '@/lib/notification-prompt': requireActual('../src/lib/notification-prompt.ts'),
    'convex/server': { makeFunctionReference: (name: string) => name },
    '@/lib/social-context': {
      useSocial: () => ({ backend: {}, state: { status: 'active', personId: 'person' } }),
    },
    '@/lib/native-release': { PLAY_TESTING_URL: 'https://example.invalid' },
    'expo-linking': { openURL: async () => {} },
    'react-native': {
      Platform: { OS: 'android' },
      AppState: { addEventListener: () => ({ remove() {} }) },
      Alert: {
        alert: (_title: string, _message: string, buttons: { onPress: () => void }[]) =>
          alerts.push(buttons),
      },
    },
  };
  const create = () =>
    mount('src/components/notification-prompt.tsx', 'NotificationPrompt', storage, overrides);
  let prompt = create();
  try {
    await settle();
    assert.equal(alerts.length, 1);
    storage.fail('phoneNotificationPromptVersion');
    alerts[0][0].onPress();
    await settle();
    assert.equal(storage.values.phoneNotificationPromptVersion, undefined);
    prompt.close();
    prompt = create();
    await settle();
    assert.equal(alerts.length, 2);
    alerts[1][0].onPress();
    await settle();
    assert.equal(storage.values.phoneNotificationPromptVersion, 'phone-notifications-v2');
    prompt.close();
    prompt = create();
    await settle();
    assert.equal(alerts.length, 2);
  } finally {
    prompt.close();
  }
});

type Element = { type: unknown; props: Record<string, any> };
function nodes(value: any): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object') return [];
  return [value, ...nodes(value.props?.children)];
}
function press(view: { value: unknown }, label: string) {
  const button = nodes(view.value).find(
    (node) =>
      (node.type === 'MenuListItem' && node.props.title === label) ||
      (node.type === 'Button' && JSON.stringify(node.props.children).includes(label)),
  );
  assert.ok(button, `Missing button ${label}`);
  assert.equal(button.props.disabled ?? false, false);
  button.props.onPress();
}
for (const fault of ['before request', 'mutation response', 'profile save'] as const) {
  test(`local lifecycle account.profileAndGroupData.delete: ${fault} failure withholds success and retry clears actual server and profile state`, async () => {
    const h = await lifecycleHarness();
    const storage = memory({
      profile: { version: 1, displayName: 'Private Name' },
      plan: [{ note: 'Private plan' }],
      personalPlan: [{ note: 'Private plan' }],
    });
    let profile = mount('src/lib/profile.tsx', 'ProfileProvider', storage);
    const store = createAppStore({
      shared: h.shared,
      readState: storage.readState as any,
      writeState: storage.writeState,
      record() {},
      profileName: () => profile.value.profile.displayName,
      onAdd() {},
      planReadable: () => true,
      flushPlan: async (plan) => {
        if (plan) await storage.writeState('plan', plan);
      },
      flushVisibility: async () => {},
      setShowRestrictedVenues() {},
    });
    store.setState({ ready: true });
    let completed = 0;
    const jsx = (type: unknown, props: any) => ({ type, props });
    const view = mount(
      'src/components/group-data-deletion.tsx',
      'GroupDataDeletion',
      storage,
      {
        'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
        'zustand/react/shallow': { useShallow: (select: unknown) => select },
        '@/lib/store': {
          useStore: (select: (state: unknown) => unknown) => select(store.getState()),
        },
        '@/lib/profile': { useProfile: () => profile.value },
        './ui/button': { Button: 'Button' },
        './ui/text': { Text: 'Text' },
        './ui/card': { Card: 'Card' },
        './ui/menu-list': { MenuListItem: 'MenuListItem' },
        './plan-options': { PlanOptions: 'PlanOptions' },
        '@/lib/appearance': {
          useAppTheme: () => ({ colors: { mutedForeground: '#75647D', primary: '#6A0DAD' } }),
        },
      },
      {
        onDeleted: () => {
          completed++;
        },
      },
    );
    try {
      await settle();
      if (fault === 'profile save') storage.fail('profile');
      else h.arm(fault);
      press(view, 'Delete profile and group data');
      await settle();
      press(view, 'Permanently delete my data');
      await settle();
      await until(() =>
        nodes(view.value).some((node) => node.props?.accessibilityRole === 'alert'),
      );
      assert.equal(completed, 0);
      assert.equal(JSON.stringify(view.value).includes('Your data was deleted.'), false);
      assert.ok(nodes(view.value).some((node) => node.props?.accessibilityRole === 'alert'));
      assert.equal(profile.value.profile.displayName, 'Private Name');
      if (fault === 'profile save') {
        assert.equal(h.shared.session, null);
        assert.deepEqual(storage.values.plan, []);
        assert.deepEqual(storage.values.personalPlan, []);
      }
      press(view, 'Permanently delete my data');
      await settle();
      await until(() => completed === 1);
      assert.equal(completed, 1);
      assert.equal(JSON.stringify(view.value).includes('Your data was deleted.'), true);
      assert.equal(h.shared.session, null);
      assert.equal((await h.reload()).session, null);
      const peer = await h.queue.get(h.host.token, h.friend);
      assert.deepEqual(
        peer.metadata.members.map((member) => member.name),
        ['Friend'],
      );
      assert.deepEqual(storage.values.plan, []);
      assert.deepEqual(storage.values.personalPlan, []);
      assert.deepEqual(storage.values.profile, { version: 1, displayName: '' });
      profile.close();
      profile = mount('src/lib/profile.tsx', 'ProfileProvider', storage);
      await settle();
      assert.equal(profile.value.profile.displayName, '');
    } finally {
      view.close();
      profile.close();
      h.close();
    }
  });
}

test('local lifecycle account.profileAndGroupData.delete: cancelling confirmation and identity changes cannot retain data while peers recover after deletion', async () => {
  const h = await lifecycleHarness();
  const other = await h.queue.create('Other Host');
  const storage = memory({ profile: { version: 1, displayName: 'Private Name' } });
  const profile = mount('src/lib/profile.tsx', 'ProfileProvider', storage);
  const store = createAppStore({
    shared: h.shared,
    readState: storage.readState as any,
    writeState: storage.writeState,
    record() {},
    profileName: () => '',
    onAdd() {},
    planReadable: () => true,
    flushPlan: async (plan) => {
      if (plan) await storage.writeState('plan', plan);
    },
    flushVisibility: async () => {},
    setShowRestrictedVenues() {},
  });
  store.setState({ ready: true });
  const jsx = (type: unknown, props: any) => ({ type, props });
  const view = mount('src/components/group-data-deletion.tsx', 'GroupDataDeletion', storage, {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    '@/lib/store': { useStore: (select: (state: unknown) => unknown) => select(store.getState()) },
    '@/lib/profile': { useProfile: () => profile.value },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
    './ui/card': { Card: 'Card' },
    './ui/menu-list': { MenuListItem: 'MenuListItem' },
    './plan-options': { PlanOptions: 'PlanOptions' },
  });
  try {
    await settle();
    const requests = h.requests.length;
    press(view, 'Delete profile and group data');
    await settle();
    press(view, 'Cancel');
    await settle();
    assert.equal(h.requests.length, requests);
    assert.equal(profile.value.profile.displayName, 'Private Name');
    assert.ok(h.shared.session);
    let release!: () => void;
    let committed = false;
    h.holdMutations(async () => {
      h.holdMutations(undefined);
      committed = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    press(view, 'Delete profile and group data');
    await settle();
    press(view, 'Permanently delete my data');
    await until(() => committed);
    try {
      await h.queue.presence(h.host.token, { scope: 'member', venueId: 'bar' }, h.friend);
    } catch (error) {
      assert.match((error as Error).message, /deletion is in progress/);
    }
    await assert.rejects(
      () => h.shared.join(inviteUrl(SHARED_BASE_URL, other.token), 'New Name'),
      /group change.*in progress/i,
    );
    release();
    await until(() => JSON.stringify(view.value).includes('Your data was deleted.'));
    await h.queue.presence(h.host.token, { scope: 'member', venueId: 'bar' }, h.friend);
    assert.deepEqual(h.shared.savedGroups, []);
    assert.deepEqual(
      (await h.queue.get(other.token, other)).metadata.members.map((member) => member.name),
      ['Other Host'],
    );
    const peer = await h.queue.get(h.host.token, h.friend);
    assert.deepEqual(
      peer.metadata.members.map((member) => member.name),
      ['Friend'],
    );
    assert.equal(peer.metadata.members[0].checkedInVenueId, 'bar');
    assert.equal(profile.value.profile.displayName, '');
    assert.equal(JSON.stringify(view.value).includes('Your data was deleted.'), true);
  } finally {
    view.close();
    profile.close();
    h.close();
  }
});

function priceComponent(
  overrides: Record<string, unknown>,
  venue = {
    id: 'oslo-price',
    name: 'Price Bar',
    address: '',
    latitude: 59.91,
    longitude: 10.75,
    offers: [],
  },
) {
  const jsx = (type: unknown, props: any) => ({ type, props });
  return mount(
    'src/components/price-proposal.tsx',
    'PriceProposal',
    memory(),
    {
      'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
      './ui/text': { Text: 'Text' },
      './ui/button': { Button: 'Button' },
      './ui/input': { Input: 'Input' },
      './ui/icon': { Icon: 'Icon' },
      './plan-options': { PlanOptions: 'PlanOptions' },
      '@/lib/appearance': {
        useAppTheme: () => ({ colors: { mutedForeground: '#75647D', primary: '#6A0DAD' } }),
      },
      './beer-select': { BeerSelect: 'BeerSelect' },
      'react-native': { View: 'View', Pressable: 'Pressable' },
      'lucide-react-native/icons/chevron-right': 'ChevronRight',
      'lucide-react-native/icons/circle-check': 'CircleCheck',
      '@/lib/beers': requireActual('../src/lib/beers.ts'),
      '@/lib/proposal-beers': requireActual('../src/lib/proposal-beers.ts'),
      '@/lib/cities': requireActual('../src/lib/cities.ts'),
      '@/lib/price-proposals': requireActual('../src/lib/price-proposals.ts'),
      '@/lib/serving-evidence': requireActual('../src/lib/serving-evidence.ts'),
      '@/lib/catalogue-provider': {
        useCatalogueApiBase: () => 'https://catalogue.invalid',
        useCatalogueData: () => [],
      },
      '@/lib/use-now': { useNow: () => new Date() },
      '@/lib/location': {
        getPriceCheckInPosition: async () => ({
          latitude: 59.91,
          longitude: 10.75,
          accuracy: 5,
          timestamp: Date.now(),
        }),
      },
      ...overrides,
    },
    { venue },
  );
}
function setPrice(view: { value: unknown }, value: string) {
  const input = nodes(view.value).find(
    (node) => node.type === 'Input' && String(node.props.accessibilityLabel).startsWith('Price ('),
  );
  assert.ok(input);
  input.props.onChangeText(value);
}

for (const action of ['check-in', 'submit'] as const) {
  for (const fault of ['before request', 'database write', 'lost response'] as const) {
    test(`local lifecycle price.${action}: ${fault} preserves a retryable form and bounds durable writes`, async () => {
      const { mkdtempSync, rmSync } = requireActual('node:fs');
      const { tmpdir } = requireActual('node:os');
      const { DatabaseSync } = requireActual('node:sqlite');
      const { openPriceProposals } = requireActual('../server/hosted/sqlite-files.ts');
      const root = mkdtempSync(path.join(tmpdir(), 'gaute-price-lifecycle-'));
      const server = openPriceProposals(root);
      const db = new DatabaseSync(path.join(root, 'price-proposals.sqlite'));
      const venue = {
        id: 'oslo-price',
        name: 'Price Bar',
        address: '',
        latitude: 59.91,
        longitude: 10.75,
        offers: [],
      };
      const catalogue = { fetchedAt: '2026-10-30', source: 'test', venues: [venue] };
      let armed = false;
      let failed = false;
      let locked = false;
      const seen: string[] = [];
      const view = priceComponent({
        $fetch: async (url: string, init: RequestInit) => {
          const method = url.endsWith('/check-in') ? 'check-in' : 'submit';
          const body = JSON.parse(String(init.body));
          if (method === action && armed && !failed && fault === 'before request') {
            failed = true;
            throw Error('Injected request failure');
          }
          seen.push(method);
          let receipt;
          try {
            receipt =
              method === 'check-in'
                ? server.checkIn(catalogue, venue.id, body.position)
                : server.propose(catalogue, venue.id, body.token, body.proposal);
          } catch (error) {
            failed = true;
            return Response.json({ error: (error as Error).message }, { status: 400 });
          }
          if (method === action && armed && !failed && fault === 'lost response') {
            failed = true;
            throw Error('Injected committed response loss');
          }
          return Response.json(receipt);
        },
      });
      try {
        if (action === 'submit') {
          press(view, 'Check in at the bar');
          await settle();
          setPrice(view, '89');
          await settle();
        }
        armed = true;
        if (fault === 'database write') {
          db.exec('BEGIN IMMEDIATE');
          locked = true;
        }
        press(view, action === 'submit' ? 'Send for review' : 'Check in at the bar');
        await settle();
        assert.equal(failed, true);
        assert.equal(
          JSON.stringify(view.value).includes('Prices are checked before the listing changes.'),
          false,
        );
        assert.ok(nodes(view.value).some((node) => node.props.accessibilityRole === 'alert'));
        if (locked) {
          db.exec('ROLLBACK');
          locked = false;
        }
        if (action === 'submit') {
          assert.equal(
            nodes(view.value).find(
              (node) =>
                node.type === 'Input' &&
                String(node.props.accessibilityLabel).startsWith('Price ('),
            )?.props.value,
            '89',
          );
          assert.equal(
            Number(db.prepare('SELECT count(*) AS n FROM price_proposals').get().n),
            fault === 'lost response' ? 1 : 0,
          );
        } else {
          assert.equal(
            Number(db.prepare('SELECT count(*) AS n FROM price_check_ins').get().n),
            fault === 'lost response' ? 1 : 0,
          );
        }
        press(view, action === 'submit' ? 'Send for review' : 'Check in at the bar');
        await settle();
        if (action === 'submit') {
          assert.equal(
            JSON.stringify(view.value).includes('Prices are checked before the listing changes.'),
            true,
          );
          assert.equal(Number(db.prepare('SELECT count(*) AS n FROM price_proposals').get().n), 1);
        } else {
          assert.equal(JSON.stringify(view.value).includes('Checked in at the bar'), true);
          assert.equal(
            Number(db.prepare('SELECT count(*) AS n FROM price_check_ins').get().n),
            fault === 'lost response' ? 2 : 1,
          );
          assert.equal(Number(db.prepare('SELECT count(*) AS n FROM price_proposals').get().n), 0);
        }
        assert.ok(seen.length >= 1);
      } finally {
        if (locked) db.exec('ROLLBACK');
        view.close();
        db.close();
        server.close();
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
}

test('local lifecycle price.checkIn: discarded responses and a new venue mount cannot restore old check-in authority', async () => {
  let resolve!: (response: Response) => void;
  let calls = 0;
  const old = priceComponent({
    $fetch: async () => {
      calls++;
      return new Promise<Response>((done) => {
        resolve = done;
      });
    },
  });
  press(old, 'Check in at the bar');
  await settle();
  assert.equal(calls, 1);
  old.close();
  const next = priceComponent(
    {
      $fetch: async () => {
        throw Error('Must not send automatically');
      },
    },
    {
      id: 'oslo-next',
      name: 'Next Bar',
      address: '',
      latitude: 59.91,
      longitude: 10.75,
      offers: [],
    },
  );
  try {
    resolve(Response.json({ token: 'old-unreachable-token', expiresAt: Date.now() + 600000 }));
    await settle();
    assert.equal(JSON.stringify(next.value).includes('Checked in at the bar'), false);
    assert.equal(JSON.stringify(next.value).includes('old-unreachable-token'), false);
    assert.ok(
      nodes(next.value).some(
        (node) =>
          node.type === 'Button' &&
          JSON.stringify(node.props.children).includes('Check in at the bar'),
      ),
    );
  } finally {
    next.close();
  }
});

test('local lifecycle price.propose: leaving an unsent draft issues no mutation and a fresh mount requires a new check-in', async () => {
  let requests = 0;
  const fetcher = async (url: string) => {
    requests++;
    assert.ok(url.endsWith('/check-in'));
    return Response.json({ token: 'discarded-draft-authority', expiresAt: Date.now() + 600000 });
  };
  const old = priceComponent({ $fetch: fetcher });
  press(old, 'Check in at the bar');
  await settle();
  setPrice(old, '89');
  await settle();
  assert.equal(requests, 1);
  old.close();
  const restarted = priceComponent({ $fetch: fetcher });
  try {
    await settle();
    assert.equal(requests, 1);
    // The dialog shows its fields before check-in, but never the old draft.
    assert.equal(
      nodes(restarted.value).find(
        (node) =>
          node.type === 'Input' && String(node.props.accessibilityLabel).startsWith('Price ('),
      )?.props.value,
      '',
    );
    assert.equal(JSON.stringify(restarted.value).includes('Checked in at the bar'), false);
    assert.equal(
      JSON.stringify(restarted.value).includes('Prices are checked before the listing changes.'),
      false,
    );
  } finally {
    restarted.close();
  }
});

for (const stage of ['plan', 'profile'] as const) {
  test(`local lifecycle account.profileAndGroupData.delete: held ${stage} persistence keeps the erasure guard until every local clear finishes`, async () => {
    const h = await lifecycleHarness();
    const other = await h.queue.create('Other Host');
    const storage = memory({
      profile: { version: 1, displayName: 'Private Name' },
      plan: [{ note: 'Private plan' }],
      personalPlan: [{ note: 'Private plan' }],
    });
    const profile = mount('src/lib/profile.tsx', 'ProfileProvider', storage);
    const store = createAppStore({
      shared: h.shared,
      readState: storage.readState as any,
      writeState: storage.writeState,
      record() {},
      profileName: () => profile.value.profile.displayName,
      onAdd() {},
      planReadable: () => true,
      flushPlan: async (plan) => {
        if (plan) await storage.writeState('plan', plan);
      },
      flushVisibility: async () => {},
      setShowRestrictedVenues() {},
    });
    store.setState({ ready: true });
    let completed = 0;
    const jsx = (type: unknown, props: any) => ({ type, props });
    const view = mount(
      'src/components/group-data-deletion.tsx',
      'GroupDataDeletion',
      storage,
      {
        'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
        'zustand/react/shallow': { useShallow: (select: unknown) => select },
        '@/lib/store': {
          useStore: (select: (state: unknown) => unknown) => select(store.getState()),
        },
        '@/lib/profile': { useProfile: () => profile.value },
        './ui/button': { Button: 'Button' },
        './ui/text': { Text: 'Text' },
        './ui/card': { Card: 'Card' },
        './ui/menu-list': { MenuListItem: 'MenuListItem' },
        './plan-options': { PlanOptions: 'PlanOptions' },
        '@/lib/appearance': {
          useAppTheme: () => ({ colors: { mutedForeground: '#75647D', primary: '#6A0DAD' } }),
        },
      },
      {
        onDeleted: () => {
          completed++;
        },
      },
    );
    let pause: ReturnType<typeof storage.hold> | undefined;
    try {
      await settle();
      pause = storage.hold(stage);
      press(view, 'Delete profile and group data');
      await settle();
      press(view, 'Permanently delete my data');
      await pause.entered;
      await settle();
      assert.equal(completed, 0);
      assert.equal(JSON.stringify(view.value).includes('Your data was deleted.'), false);
      assert.equal(h.shared.session, null);
      const invite = inviteUrl(SHARED_BASE_URL, other.token);
      await assert.rejects(
        () => store.getState().joinShared(invite, 'New Name'),
        /delet|progress/i,
      );
      await assert.rejects(() => store.getState().createShared('New Name'), /delet|progress/i);
      await assert.rejects(() => h.shared.join(invite, 'New Name'), /delet|progress/i);
      assert.throws(
        () =>
          store.getState().add({
            id: 'bar',
            name: 'New Bar',
            address: '',
            latitude: 59.91,
            longitude: 10.75,
            offers: [],
          }),
        /delet|progress/i,
      );
      if (stage === 'profile')
        await assert.rejects(() => profile.value.saveName('New Name'), /clear|delet|progress/i);
      assert.deepEqual(
        (await h.queue.get(other.token, other)).metadata.members.map((member) => member.name),
        ['Other Host'],
      );
      pause.release();
      await until(() => completed === 1);
      assert.deepEqual(h.shared.savedGroups, []);
      assert.deepEqual(storage.values.plan, []);
      assert.deepEqual(storage.values.personalPlan, []);
      assert.deepEqual(storage.values.profile, { version: 1, displayName: '' });
      assert.equal((await h.reload()).session, null);
      assert.equal(JSON.stringify(view.value).includes('Your data was deleted.'), true);
    } finally {
      pause?.release();
      view.close();
      profile.close();
      h.close();
    }
  });
}

for (const action of [
  'createShared',
  'joinShared',
  'openNotificationGroup',
  'saveRoute',
  'prepareForRestart',
] as const) {
  test(`local lifecycle account deletion drains the earlier ${action} plan write and rejects its stale continuation`, async () => {
    const h = await lifecycleHarness();
    const other = await h.queue.create('Other Host');
    const notificationGroupId = h.shared.session!.snapshot.metadata!.notificationGroupId!;
    assert.equal(typeof notificationGroupId, 'string');
    await h.shared.leave();
    const privatePlan = [
      {
        id: 'private-plan',
        kind: 'bar' as const,
        venueId: 'bar',
        venue: 'Private Bar',
        beer: '',
        price: 0,
        ml: 0,
        done: false,
        note: 'Private saved note',
        condition: '',
        addedAt: '2026-10-30',
      },
    ];
    const storage = memory({ plan: privatePlan, personalPlan: [] });
    const store = createAppStore({
      shared: h.shared,
      readState: storage.readState as any,
      writeState: storage.writeState,
      record() {},
      profileName: () => 'Private Name',
      onAdd() {},
      planReadable: () => true,
      flushPlan: async (plan) => {
        if (plan) await storage.writeState('plan', plan);
      },
      flushVisibility: async () => {},
      setShowRestrictedVenues() {},
    });
    store.setState({ ready: true, plan: privatePlan });
    const pause = storage.hold(action === 'prepareForRestart' ? 'plan' : 'personalPlan');
    const { routeFixture } = requireActual('./route-fixture.ts');
    const requestsBefore = h.requests.length;
    let platformReloads = 0;
    const run = () => {
      const state = store.getState();
      if (action === 'createShared') return state.createShared('Private Name');
      if (action === 'joinShared')
        return state.joinShared(inviteUrl(SHARED_BASE_URL, other.token), 'Private Name');
      if (action === 'openNotificationGroup')
        return state.openNotificationGroup(notificationGroupId);
      if (action === 'saveRoute') return state.saveRoute('Private route', routeFixture());
      const { restartAfterSaving } = requireActual('../src/lib/update-controller.ts');
      return restartAfterSaving(state.prepareForRestart, async () => {
        platformReloads++;
      });
    };
    const outcome = run().then(
      () => ({ success: true, error: undefined as unknown }),
      (error: unknown) => ({ success: false, error }),
    );
    let deletionFinished = false;
    try {
      await pause.entered;
      const deletion = store
        .getState()
        .deleteAllGroupData()
        .then(() => {
          deletionFinished = true;
        });
      await settle();
      assert.equal(
        deletionFinished,
        false,
        'Deletion must drain the earlier held write before reporting success',
      );
      pause.release();
      const previous = await outcome;
      assert.equal(previous.success, false);
      assert.match((previous.error as Error).message, /delet/i);
      await deletion;
      assert.equal(deletionFinished, true);
      assert.equal(platformReloads, 0);
      assert.deepEqual(store.getState().plan, []);
      assert.deepEqual(storage.values.plan, []);
      assert.deepEqual(storage.values.personalPlan, []);
      assert.deepEqual(h.shared.savedGroups, []);
      const restored = await h.reload();
      assert.equal(restored.session, null);
      assert.deepEqual(restored.savedGroups, []);
      const rows = await h.t.run(async (ctx) => ({
        groups: await ctx.db.query('groups').collect(),
        members: await ctx.db.query('members').collect(),
      }));
      assert.equal(rows.groups.length, 2);
      assert.deepEqual(rows.members.map((member) => member.value.name).sort(), [
        'Friend',
        'Other Host',
      ]);
      assert.equal(
        h.requests
          .slice(requestsBefore)
          .some((request) =>
            ['prepareCreate', 'create', 'prepareJoin', 'member', 'routes'].includes(request.method),
          ),
        false,
        'The stale preflight must not create authority or publish a route',
      );
      assert.equal((await h.queue.get(other.token, other)).metadata.members.length, 1);
    } finally {
      pause.release();
      h.close();
    }
  });
}

test('first-open notification choice works before joining a group and persists all-alert registration without prompting again', async () => {
  const storage = memory();
  const alerts: { onPress: () => void }[][] = [];
  const permissions: boolean[] = [];
  const mutations: string[] = [];
  const backend = {
    mutation: async (name: string) => {
      mutations.push(name);
    },
  };
  const state = {
    ready: true,
    shared: false,
    readonly: false,
    pendingPushRegistration: false,
    pushEnabled: false,
    currentMemberId: undefined,
    enablePush: async () => {
      throw Error('No group exists yet');
    },
  };
  const overrides = {
    'zustand/react/shallow': { useShallow: (selector: unknown) => selector },
    '@/lib/store': { useStore: (selector: (value: unknown) => unknown) => selector(state) },
    '@/lib/social-context': {
      useSocial: () => ({ backend, state: { status: 'active', personId: 'person' } }),
    },
    'convex/server': { makeFunctionReference: (name: string) => name },
    '@/lib/notifications': {
      supportsPush: true,
      pushToken: async (request: boolean) => {
        permissions.push(request);
        return 'push';
      },
    },
    '@/lib/notification-prompt': requireActual('../src/lib/notification-prompt.ts'),
    'react-native': {
      Platform: { OS: 'ios' },
      AppState: { addEventListener: () => ({ remove() {} }) },
      Alert: {
        alert: (_title: string, _message: string, buttons: { onPress: () => void }[]) =>
          alerts.push(buttons),
      },
    },
  };
  const create = () =>
    mount('src/components/notification-prompt.tsx', 'NotificationPrompt', storage, overrides);
  let prompt = create();
  try {
    await until(() => alerts.length === 1);
    assert.deepEqual(permissions, [], 'No OS permission request before agreeing');
    alerts[0][1].onPress();
    await until(
      () =>
        (storage.values.allNotificationConsent as { socialPending: boolean })?.socialPending ===
        false,
    );
    assert.deepEqual(permissions, [true]);
    assert.deepEqual(mutations, ['socialNotifications:enableAll']);
    prompt.close();
    prompt = create();
    await settle();
    assert.equal(alerts.length, 1);
    assert.deepEqual(permissions, [true]);
    assert.deepEqual(mutations, ['socialNotifications:enableAll']);
  } finally {
    prompt.close();
  }
});
