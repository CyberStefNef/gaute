import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { restartAfterSaving } from '../src/lib/update-controller';
import { PLAY_TESTING_URL } from '../src/lib/native-release';

function settings(platform = 'android') {
  const state: unknown[] = [];
  let index = 0;
  let result = 'current';
  const actions: string[] = [];
  const updates = {
    isEnabled: true,
    isUpdatePending: false,
    isDownloading: false,
    isChecking: false,
    checkError: undefined as Error | undefined,
    downloadError: undefined as Error | undefined,
  };
  const appUpdateInfo = {
    version: '1.2.3',
    build: '1072',
    runtime: 'actual-native-runtime',
    updateId: 'running-update-id',
    embedded: false,
    emergencyReason: '',
  };
  const react = {
    useState: (initial: unknown) => {
      const slot = index++;
      if (!(slot in state)) state[slot] = initial;
      return [
        state[slot],
        (value: unknown) => {
          state[slot] = value;
        },
      ];
    },
  };
  const jsx = (type: any, props: any) =>
    typeof type === 'function' ? type(props) : { type, props };
  const mocks: Record<string, unknown> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': {
      Platform: { OS: platform },
      Linking: { openURL: (url: string) => actions.push(url) },
    },
    'expo-updates': {
      ...updates,
      useUpdates: () => updates,
      reloadAsync: async () => {
        actions.push('reloaded');
      },
    },
    'expo-constants': {
      __esModule: true,
      default: { expoConfig: { version: 'old-ota-config-version' } },
    },
    '@/lib/language': {
      useTranslation: () => ({
        t: (value: string) => value,
        preference: 'system',
        setPreference() {},
        error: '',
      }),
    },
    '@/lib/appearance': {
      useAppTheme: () => ({ colors: {}, preference: 'system', setPreference() {} }),
    },
    '@/lib/store': {
      useStore: () => ({
        prepareForRestart: async () => {
          actions.push('saved');
        },
      }),
    },
    '@/lib/app-updates': { appUpdateInfo, checkAppUpdate: async () => result },
    '@/lib/update-controller': { restartAfterSaving },
    '@/lib/native-release': { PLAY_TESTING_URL },
    '@/lib/shared-protocol': { SHARED_BASE_URL: 'https://gaute.beer' },
    '@/lib/analytics': { AnalyticsSettings: 'Analytics' },
    '@/components/currency-settings': { CurrencySettings: 'CurrencySettings' },
    '@/components/venue-visibility-settings': { VenueVisibilitySettings: 'Visibility' },
    '@/components/ui/text': { Text: 'Text' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/card': { Card: 'Card' },
    './settings-section': { SettingsSection: 'Section' },
    './ui/menu-list': { MenuListItem: 'MenuListItem' },
    '@/components/ui/toggle-group': {
      ToggleGroup: 'ToggleGroup',
      ToggleGroupItem: 'ToggleGroupItem',
    },
    './android-upgrade-actions': { AndroidUpgradeActions: 'AndroidUpgradeActions' },
    '@/lib/app-tour': { useAppTour: { getState: () => ({ begin() {} }) } },
  };
  const module = { exports: {} as { AccountSettings: () => any } };
  vm.runInNewContext(
    transformSync(readFileSync('src/components/account-settings.tsx', 'utf8'), {
      loader: 'tsx',
      jsx: 'automatic',
      format: 'cjs',
    }).code,
    {
      module,
      exports: module.exports,
      __DEV__: false,
      require: (name: string) => {
        if (name.startsWith('lucide-react-native/icons/'))
          return { __esModule: true, default: 'Icon' };
        assert.ok(name in mocks, 'Unexpected import: ' + name);
        return mocks[name];
      },
    },
  );
  const render = () => {
    index = 0;
    return module.exports.AccountSettings();
  };
  return {
    render,
    updates,
    appUpdateInfo,
    actions,
    result: (value: string) => {
      result = value;
    },
  };
}
function text(node: any): string {
  if (node == null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(text).join('');
  return typeof node === 'object' ? text(node.props?.children) : String(node);
}
function button(node: any, label: string): any {
  if (!node) return undefined;
  if (Array.isArray(node)) return node.map((child) => button(child, label)).find(Boolean);
  if (node.type === 'Button' && text(node) === label) return node;
  return button(node.props?.children, label);
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('Settings exposes an already-downloaded background update and restarts only after saving', async () => {
  const view = settings();
  view.updates.isUpdatePending = true;
  const tree = view.render();
  assert.match(text(tree), /Update ready/);
  assert.doesNotMatch(text(tree), /Up to date/);
  const restart = button(tree, 'Restart to update');
  assert.ok(restart);
  restart.props.onPress();
  await flush();
  assert.deepEqual(view.actions, ['saved', 'reloaded']);
});

test('background download state replaces a previous current message and becomes restartable when complete', async () => {
  const view = settings();
  button(view.render(), 'Check for update').props.onPress();
  await flush();
  assert.match(text(view.render()), /Up to date/);
  view.updates.isDownloading = true;
  const downloading = view.render();
  assert.match(text(downloading), /Downloading update/);
  assert.doesNotMatch(text(downloading), /Up to date/);
  view.updates.isDownloading = false;
  view.updates.isUpdatePending = true;
  assert.ok(button(view.render(), 'Restart to update'));
});

test('Settings reports failed launch and failed downloads without claiming the app is current', async () => {
  for (const result of ['failed', 'unavailable']) {
    const view = settings();
    view.result(result);
    button(view.render(), 'Check for update').props.onPress();
    await flush();
    const output = text(view.render());
    assert.doesNotMatch(output, /Up to date/);
    assert.match(output, result === 'failed' ? /could not start/ : /could not be downloaded/);
  }
});

test('Settings shows the app version and actionable recovery without internal update diagnostics', () => {
  const view = settings();
  const output = text(view.render());
  assert.doesNotMatch(
    output,
    /Build:|Runtime:|Running update:|actual-native-runtime|running-update-id/,
  );
  assert.match(output, /Gaute · v1.2.3/);
  assert.doesNotMatch(output, /old-ota-config-version/);
  view.appUpdateInfo.emergencyReason = 'Previous update failed to launch';
  assert.match(text(view.render()), /An update could not start/);
  assert.doesNotMatch(text(view.render()), /Previous update failed to launch/);
});

test('a background update error cannot leave a previous up-to-date message visible', async () => {
  const view = settings();
  button(view.render(), 'Check for update').props.onPress();
  await flush();
  assert.match(text(view.render()), /Up to date/);
  view.updates.downloadError = Error('Asset download failed');
  const failed = text(view.render());
  assert.doesNotMatch(failed, /Up to date/);
  assert.match(failed, /Updates unavailable/);
});

test('the website Android action opens the Play testing programme without an APK fallback', () => {
  const view = settings('web');
  const tree = view.render();
  const play = button(tree, 'Google Play');
  assert.ok(play);
  play.props.onPress();
  assert.deepEqual(view.actions, [PLAY_TESTING_URL]);
  assert.equal(button(tree, 'Download Android app'), undefined);
});
