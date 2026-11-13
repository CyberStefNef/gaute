import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { LocalUsage, type LocalUsageData } from '../src/lib/local-usage-policy';

type Element = { type: unknown; props: Record<string, any> };
const turn = async () => {
  for (let index = 0; index < 8; index++)
    await new Promise<void>((resolve) => setImmediate(resolve));
};
function storage(enabled = false) {
  const now = Date.UTC(2026, 9, 30, 12);
  let data: LocalUsageData = {
    version: 1,
    enabled,
    days: enabled ? [{ day: '2026-10-30', counts: { beer_added: 3 } }] : [],
  };
  let fail = false,
    failRead = false,
    unreadable = false;
  const adapter = {
    read: async () => {
      if (unreadable || failRead) {
        failRead = false;
        throw Error('Injected unreadable storage');
      }
      return structuredClone(data);
    },
    write: async (next: LocalUsageData) => {
      if (fail) {
        fail = false;
        throw Error('Injected device storage failure');
      }
      data = structuredClone(next);
    },
  };
  return {
    create: () => new LocalUsage(adapter, () => now),
    failNext: () => {
      fail = true;
    },
    failNextRead: () => {
      failRead = true;
    },
    setUnreadable: (value: boolean) => {
      unreadable = value;
    },
    saved: () => structuredClone(data),
  };
}

/** Execute the actual Settings route and its statistics child against the real
 * model. Hooks and host elements are substituted; this does not prove native
 * text selection, physical rendering, OS storage or browser interaction. */
function mount(usage: LocalUsage) {
  const hooks: any[] = [];
  let index = 0,
    live = true,
    queued = false;
  let tree: Element;
  const schedule = () => {
    if (!live || queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (live) render();
    });
  };
  const jsx = (type: unknown, props: Record<string, any>) => ({ type, props });
  const react = {
    useState(initial: unknown) {
      const slot = index++;
      hooks[slot] ??= { value: initial };
      return [
        hooks[slot].value,
        (next: any) => {
          hooks[slot].value = typeof next === 'function' ? next(hooks[slot].value) : next;
          schedule();
        },
      ];
    },
    useSyncExternalStore(subscribe: LocalUsage['subscribe'], snapshot: LocalUsage['snapshot']) {
      const slot = index++;
      hooks[slot] ??= { unsubscribe: subscribe(schedule) };
      return snapshot();
    },
  };
  const mocks: Record<string, unknown> = {
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ open() {} }) },
    'expo-router': { useLocalSearchParams: () => ({}) },
    '@/lib/social-context': { useSocial: () => ({ enabled: false }) },
    '@/components/social-ghost': { SocialPrivacySettings: 'SocialPrivacySettings' },
    '@/components/ui/menu-list': { MenuListItem: 'MenuListItem' },
    '@/components/settings-section': { SettingsSection: 'SettingsSection' },
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/lib/local-usage': { useLocalUsage: () => usage },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    '@/lib/store': {
      useStore: (selector: (state: unknown) => unknown) => selector({ savedGroups: [] }),
    },
    '@/components/screen': {
      Screen: 'Screen',
      ScreenHeader: 'ScreenHeader',
      ScreenScroll: 'ScreenScroll',
    },
    '@/components/account-settings': { AccountSettings: 'AccountSettings' },
    '@/components/offline-maps-settings': { OfflineMapsSettings: 'OfflineMapsSettings' },
    '@/components/group-data-deletion': { GroupDataDeletion: 'GroupDataDeletion' },
    './ui/card': { Card: 'Card' },
    './ui/button': { Button: 'Button' },
    './ui/text': { Text: 'Text' },
  };
  function load(file: string) {
    const module = { exports: {} as any };
    const code = transformSync(readFileSync(file, 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
      jsx: 'automatic',
    }).code;
    new Function('require', 'module', 'exports', code)(
      (name: string) => {
        assert.ok(name in mocks, 'Unexpected UI dependency ' + name);
        return mocks[name];
      },
      module,
      module.exports,
    );
    return module.exports;
  }
  mocks['@/components/local-usage-settings'] = load('src/components/local-usage-settings.tsx');
  const settings = load('src/app/settings.tsx').default;
  function expand(value: any): any {
    if (Array.isArray(value)) return value.map(expand);
    if (!value || typeof value !== 'object') return value;
    if (typeof value.type === 'function') return expand(value.type(value.props));
    return { ...value, props: { ...value.props, children: expand(value.props.children) } };
  }
  function render() {
    index = 0;
    tree = expand(settings());
  }
  function all(value: any): Element[] {
    if (Array.isArray(value)) return value.flatMap((entry) => all(entry));
    if (!value || typeof value !== 'object') return [];
    return [value, ...all(value.props.children)];
  }
  function text(value: any): string {
    if (Array.isArray(value)) return value.map(text).join('');
    if (!value || typeof value !== 'object') return value == null ? '' : String(value);
    return text(value.props.children);
  }
  function button(label: string) {
    const found = all(tree).find((element) => element.type === 'Button' && text(element) === label);
    assert.ok(found, 'Settings must expose ' + label);
    return found;
  }
  render();
  return {
    button,
    elements: () => all(tree),
    async press(label: string) {
      const control = button(label);
      assert.equal(!!control.props.disabled, false, label + ' must be actionable');
      control.props.onPress();
      await turn();
    },
    report() {
      const value = all(tree).find(
        (element) =>
          element.type === 'Text' && element.props.accessibilityLabel === 'Gaute device statistics',
      );
      assert.ok(value, 'Show report must expose the actual model report');
      assert.equal(value.props.selectable, true);
      return JSON.parse(value.props.children);
    },
    close() {
      live = false;
      for (const hook of hooks) hook?.unsubscribe?.();
    },
  };
}

test('Settings enables real local counters, exposes their selectable report, and Stop retains counts across restart', async () => {
  const disk = storage(),
    usage = disk.create();
  let view = mount(usage);
  try {
    assert.equal(view.button('Enable device statistics').props.disabled, true);
    await usage.load();
    await turn();
    await view.press('Enable device statistics');
    assert.equal(disk.saved().enabled, true);
    usage.record('beer_added');
    await turn();
    await view.press('Show report');
    assert.equal(view.report().totals.beer_added, 1);
    assert.equal(view.report().format, 'gaute-device-usage-v1');
    await view.press('Stop device counting');
    assert.equal(disk.saved().enabled, false);
    const retained = disk.saved().days;
    usage.record('beer_added');
    await turn();
    assert.deepEqual(disk.saved().days, retained);
    view.close();
    const restarted = disk.create();
    await restarted.load();
    view = mount(restarted);
    assert.equal(view.button('Enable device statistics').props.disabled, false);
    await view.press('Show report');
    assert.equal(view.report().totals.beer_added, 1);
  } finally {
    view.close();
  }
});

test('Settings can delete legacy enabled counters and stop their collection durably', async () => {
  const disk = storage(true),
    usage = disk.create();
  await usage.load();
  const view = mount(usage);
  try {
    await view.press('Show report');
    assert.equal(view.report().totals.beer_added, 3);
    await view.press('Delete counts & stop');
    assert.deepEqual(disk.saved(), { version: 1, enabled: false, days: [] });
    assert.deepEqual(view.report().days, []);
    const restarted = disk.create();
    await restarted.load();
    assert.equal(restarted.snapshot().enabled, false);
    assert.deepEqual(restarted.snapshot().days, []);
  } finally {
    view.close();
  }
});

test('Settings failed enable stays off and exposes the saved error until explicit enable retry succeeds', async () => {
  const disk = storage(),
    usage = disk.create();
  await usage.load();
  const view = mount(usage);
  try {
    disk.failNext();
    await view.press('Enable device statistics');
    assert.equal(disk.saved().enabled, false);
    assert.equal(usage.snapshot().enabled, false);
    assert.ok(view.elements().some((element) => element.props.accessibilityRole === 'alert'));
    usage.record('beer_added');
    await turn();
    assert.deepEqual(disk.saved().days, []);
    await view.press('Enable device statistics');
    assert.equal(disk.saved().enabled, true);
    assert.equal(usage.snapshot().error, '');
    usage.record('beer_added');
    await turn();
    assert.equal(disk.saved().days[0].counts.beer_added, 1);
  } finally {
    view.close();
  }
});

test('Settings keeps Stop retry reachable after a failed opt-out without erasing retained counts', async () => {
  const disk = storage(true),
    usage = disk.create();
  await usage.load();
  const view = mount(usage);
  try {
    disk.failNext();
    await view.press('Stop device counting');
    assert.equal(usage.snapshot().enabled, false);
    assert.equal(disk.saved().enabled, true);
    assert.equal(view.button('Stop device counting').props.disabled, false);
    await view.press('Stop device counting');
    assert.equal(disk.saved().enabled, false);
    assert.equal(disk.saved().days[0].counts.beer_added, 3);
    const restarted = disk.create();
    await restarted.load();
    assert.equal(restarted.snapshot().enabled, false);
    assert.equal(restarted.snapshot().days[0].counts.beer_added, 3);
    assert.equal(restarted.snapshot().error, '');
  } finally {
    view.close();
  }
});

test('Settings failed count deletion remains retryable and successful retry survives restart', async () => {
  const disk = storage(true),
    usage = disk.create();
  await usage.load();
  const view = mount(usage);
  try {
    disk.failNext();
    await view.press('Delete counts & stop');
    assert.equal(disk.saved().enabled, true);
    assert.equal(disk.saved().days[0].counts.beer_added, 3);
    assert.equal(usage.snapshot().enabled, false);
    assert.ok(view.elements().some((element) => element.props.accessibilityRole === 'alert'));
    await view.press('Delete counts & stop');
    assert.deepEqual(disk.saved(), { version: 1, enabled: false, days: [] });
    const restarted = disk.create();
    await restarted.load();
    assert.equal(restarted.snapshot().enabled, false);
    assert.deepEqual(restarted.snapshot().days, []);
  } finally {
    view.close();
  }
});

test('Settings Stop retry preserves legacy counters when loading read succeeds but pruning write fails', async () => {
  const disk = storage(true),
    usage = disk.create();
  disk.failNext();
  await usage.load();
  const view = mount(usage);
  try {
    assert.equal(usage.snapshot().enabled, false);
    assert.ok(usage.snapshot().error);
    assert.equal(disk.saved().enabled, true);
    await view.press('Show report');
    assert.equal(view.report().totals.beer_added, 3);
    await view.press('Stop device counting');
    assert.equal(disk.saved().enabled, false);
    assert.equal(disk.saved().days[0].counts.beer_added, 3);
    const restarted = disk.create();
    await restarted.load();
    assert.equal(restarted.snapshot().enabled, false);
    assert.equal(restarted.snapshot().days[0].counts.beer_added, 3);
  } finally {
    view.close();
  }
});

test('Settings exposes no invented counters and stays off when initial statistics storage cannot be read', async () => {
  const writes: LocalUsageData[] = [];
  const usage = new LocalUsage({
    read: async () => {
      throw Error('Injected unreadable storage');
    },
    write: async (value) => {
      writes.push(value);
    },
  });
  await usage.load();
  const view = mount(usage);
  try {
    assert.equal(usage.snapshot().enabled, false);
    assert.deepEqual(usage.snapshot().days, []);
    assert.ok(usage.snapshot().error);
    assert.deepEqual(writes, []);
    await view.press('Show report');
    assert.deepEqual(view.report().days, []);
    assert.deepEqual(view.report().totals, {});
    usage.record('beer_added');
    await turn();
    assert.deepEqual(writes, []);
  } finally {
    view.close();
  }
});

test('Settings Stop after a transient initial read failure recovers the saved counters before persisting its opt-out', async () => {
  const disk = storage(true),
    usage = disk.create();
  disk.failNextRead();
  await usage.load();
  const view = mount(usage);
  try {
    assert.equal(usage.snapshot().enabled, false);
    assert.deepEqual(usage.snapshot().days, []);
    assert.equal(disk.saved().days[0].counts.beer_added, 3);
    await view.press('Stop device counting');
    assert.equal(disk.saved().enabled, false);
    assert.equal(disk.saved().days[0].counts.beer_added, 3);
    await view.press('Show report');
    assert.equal(view.report().totals.beer_added, 3);
    const restarted = disk.create();
    await restarted.load();
    assert.equal(restarted.snapshot().enabled, false);
    assert.equal(restarted.snapshot().days[0].counts.beer_added, 3);
  } finally {
    view.close();
  }
});

test('Settings cannot overwrite persistently unreadable counters through preference actions but explicit Delete remains available', async () => {
  const disk = storage(true),
    usage = disk.create();
  const original = disk.saved();
  disk.setUnreadable(true);
  await usage.load();
  const view = mount(usage);
  try {
    for (const action of ['Stop device counting', 'Enable device statistics']) {
      await view.press(action);
      assert.deepEqual(disk.saved(), original);
      assert.equal(usage.snapshot().enabled, false);
      assert.ok(usage.snapshot().error);
    }
    usage.record('beer_added');
    await turn();
    assert.deepEqual(disk.saved(), original);
    await view.press('Delete counts & stop');
    assert.deepEqual(disk.saved(), { version: 1, enabled: false, days: [] });
    disk.setUnreadable(false);
    const restarted = disk.create();
    await restarted.load();
    assert.equal(restarted.snapshot().enabled, false);
    assert.deepEqual(restarted.snapshot().days, []);
  } finally {
    view.close();
  }
});
