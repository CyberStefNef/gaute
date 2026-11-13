import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { sharedState } from '../src/lib/app-state';
import * as promptPolicy from '../src/lib/notification-prompt';
import { lifecycleHarness, lifecycleNextPushToken } from './lifecycle-boundary-fixture';

type Element = { type: unknown; props: Record<string, any> };
function component(path: string, state: Record<string, unknown>, supportsPush = true) {
  const effects: (() => unknown)[] = [],
    calls: string[] = [];
  const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props });
  const react = {
    createElement: (type: unknown, props: Record<string, unknown>, ...children: unknown[]) =>
      jsx(type, { ...props, children }),
    useRef: (value: unknown) => ({ current: value }),
    useState: (value: unknown) => [value, () => {}],
    useEffect: (effect: () => unknown) => {
      effects.push(effect);
    },
    useCallback: (callback: unknown) => callback,
  };
  const notifications = {
    supportsPush,
    pushToken: async () => {
      calls.push('pushToken');
      return lifecycleNextPushToken;
    },
    observeNotifications: () => () => {},
    observePushTokenChanges: () => {
      calls.push('observePushTokenChanges');
      return () => {};
    },
    notificationSettingsRequired: async () => false,
    showNotificationGroup: () => () => {},
  };
  const code = transformSync(readFileSync(path, 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module = { exports: {} as Record<string, (...args: any[]) => any> };
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (id === 'react') return react;
      if (id === 'convex/server') return { makeFunctionReference: (name: string) => name };
      if (id === '@/lib/social-context')
        return {
          useSocial: () => ({ backend: {}, state: { status: 'active', personId: 'person' } }),
        };
      if (id === './social-notification-registration')
        return { SocialNotificationRegistration: () => null };
      if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'Fragment' };
      if (id === 'zustand/react/shallow') return { useShallow: (selector: unknown) => selector };
      if (id === '@/lib/store')
        return { useStore: (selector: (value: unknown) => unknown) => selector(state) };
      if (id === '@/lib/language')
        return {
          useTranslation: () => ({ t: (text: string) => text, language: 'en', locale: 'en' }),
        };
      if (id === '@/lib/use-app-navigation') return { useAppNavigation: () => ({ open() {} }) };
      if (id === '@/lib/appearance')
        return { useAppTheme: () => ({ colors: { primary: '#000' } }) };
      if (id === 'react-native')
        return {
          View: 'View',
          Alert: { alert: () => calls.push('alert') },
          Platform: { OS: 'android' },
          AppState: { addEventListener: () => ({ remove() {} }) },
          Linking: { openSettings: async () => {} },
        };
      if (id === 'expo-router') return { useFocusEffect() {}, useLocalSearchParams: () => ({}) };
      if (id === 'expo-linking') return { openURL: async () => {} };
      if (id === '@/lib/notifications') return notifications;
      if (id === '@/lib/storage')
        return {
          readState: async (key: string) => {
            calls.push(
              key === promptPolicy.allNotificationConsentKey ? 'readConsent' : 'readPrompt',
            );
            return null;
          },
          writeState: async () => {},
        };
      if (id === '@/lib/notification-prompt') return promptPolicy;
      if (id === '@/lib/native-release') return { PLAY_TESTING_URL: 'https://example.org' };
      if (id === '@/lib/notification-policy')
        return { NotificationPermissionError: class extends Error {} };
      if (id.startsWith('lucide-react-native/')) return { default: 'Icon' };
      if (id.startsWith('@/components/'))
        return Object.fromEntries(
          ['Screen', 'ScreenHeader', 'ScreenScroll', 'EmptyState', 'Button', 'Card', 'Text'].map(
            (name) => [name, name],
          ),
        );
      throw new Error(`Unhandled component dependency ${id}`);
    },
    module,
    module.exports,
  );
  return { exports: module.exports, effects, calls };
}
function nodes(value: any): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object') return [];
  return [value, ...nodes(value.props?.children)];
}
async function turn() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test('pending-only push authority remains visible and the executed screen revokes it without enabling', async () => {
  const h = await lifecycleHarness();
  try {
    h.arm('mutation response', 'subscribe');
    await assert.rejects(() => h.shared.enablePush(lifecycleNextPushToken, 'en'));
    const restored = await h.reload();
    assert.equal(sharedState(restored).pushEnabled, false);
    assert.equal(sharedState(restored).pendingPushRegistration, true);
    for (const supported of [false, true]) {
      let disabled = 0,
        enabled = 0;
      const view = component(
        'src/components/group-notification-settings.tsx',
        {
          ...sharedState(restored),
          ready: true,
          disablePush: async () => {
            disabled++;
          },
          enablePush: async () => {
            enabled++;
          },
        },
        supported,
      );
      const tree = view.exports.GroupNotificationSettings();
      const button = nodes(tree).find(
        (node) => node.props?.label === 'Group alerts' && node.props.checked,
      );
      assert.ok(button, `revocation must remain reachable with native push support=${supported}`);
      button.props.onPress();
      await turn();
      assert.equal(disabled, 1);
      assert.equal(enabled, 0);
      assert.equal(view.calls.includes('pushToken'), false);
    }
    await restored.disablePush();
    assert.equal(sharedState(restored).pendingPushRegistration, false);
    assert.equal(sharedState(await h.reload()).pendingPushRegistration, false);
  } finally {
    h.close();
  }
});

for (const pushEnabled of [false, true]) {
  test(`executed observer and prompt do not re-register uncertain authority while enabled=${pushEnabled}`, async () => {
    const state = {
      ready: true,
      shared: true,
      readonly: false,
      currentMemberId: 'host',
      pushEnabled,
      pendingPushRegistration: true,
      enablePush: async () => {
        throw new Error('unexpected enable');
      },
    };
    for (const [path, name] of [
      ['src/components/notification-observer.tsx', 'NotificationObserver'],
      ['src/components/notification-prompt.tsx', 'NotificationPrompt'],
    ]) {
      const view = component(path, state);
      assert.equal(view.exports[name]()?.props.enablePush, undefined);
      for (const effect of view.effects) effect();
      await turn();
      assert.deepEqual(view.calls, name === 'NotificationPrompt' ? ['readConsent'] : [], path);
    }
  });
}

test('the observer and prompt harness executes enabled refresh and ordinary permission prompting', async () => {
  let enabled = 0;
  const state = {
    ready: true,
    shared: true,
    readonly: false,
    currentMemberId: 'host',
    pushEnabled: true,
    pendingPushRegistration: false,
    enablePush: async () => {
      enabled++;
    },
  };
  const observer = component('src/components/notification-observer.tsx', state);
  observer.exports.NotificationObserver();
  for (const effect of observer.effects) effect();
  await turn();
  assert.equal(enabled, 1);
  assert.ok(observer.calls.includes('pushToken'));
  const prompt = component('src/components/notification-prompt.tsx', {
    ...state,
    pushEnabled: false,
  });
  prompt.exports.NotificationPrompt();
  for (const effect of prompt.effects) effect();
  await turn();
  assert.deepEqual([...prompt.calls].sort(), ['alert', 'readConsent', 'readPrompt']);
});
