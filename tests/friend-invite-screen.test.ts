import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function invitation(platform: string, backend: unknown = null) {
  let index = 0;
  const state: unknown[] = [];
  const target = { id: 'j57syntheticidentifier', token: 'a'.repeat(72) };
  const handoffs: unknown[] = [];
  const jsx = (type: unknown, props: any) => ({ type, props });
  const mocks: Record<string, unknown> = {
    react: {
      useState: (initial: unknown) => {
        const key = index++;
        if (!(key in state)) state[key] = initial;
        return [
          state[key],
          (value: unknown) => {
            state[key] = value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Platform: { OS: platform }, View: 'View', ActivityIndicator: 'Spinner' },
    'expo-router': { useLocalSearchParams: () => ({}) },
    'expo-linking': { useLinkingURL: () => null },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({}) },
    '@/lib/social-links': { socialInviteTarget: () => target },
    '@/lib/link-actions': {
      openSocialInviteInApp: async (...args: unknown[]) => {
        handoffs.push(args);
      },
    },
    '@/lib/social-context': { useSocial: () => ({ backend }) },
    '@/lib/appearance': { useAppTheme: () => ({ colors: {} }) },
    '@/lib/language': { useTranslation: () => ({ t: (value: string) => value }) },
    '@/components/screen': { Screen: 'Screen', ScreenHeader: 'Header', ScreenScroll: 'Scroll' },
    '@/components/social-entry': { SocialEntry: 'ProfileGate' },
    '@/components/ui/icon': { Icon: 'Icon' },
    '@/components/ui/text': { Text: 'Text' },
    '@/components/ui/button': { Button: 'Button' },
    '../../convex/_generated/api': { api: { social: { acceptFriendInvite: 'accept' } } },
  };
  const module = { exports: {} as { default: () => any } };
  const code = transformSync(readFileSync('src/app/friend-invite.tsx', 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      if (name.startsWith('lucide-react-native/')) return { default: 'Glyph' };
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  function buttons() {
    index = 0;
    const result: { label: string; gated: boolean; props: any }[] = [];
    const text = (node: any): string =>
      !node
        ? ''
        : typeof node === 'string'
          ? node
          : Array.isArray(node)
            ? node.map(text).join('')
            : text(node.props?.children);
    const walk = (node: any, gated = false) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) return node.forEach((child) => walk(child, gated));
      if (node.type === 'Button') result.push({ label: text(node), gated, props: node.props });
      walk(node.props?.children, gated || node.type === 'ProfileGate');
    };
    walk(module.exports.default());
    return result;
  }
  return { buttons, handoffs, target };
}

test('web invitation offers app handoff before profile setup and without accepting', async () => {
  const h = invitation('web');
  const open = h.buttons().find((button) => button.label === 'Open in app');
  assert.ok(open);
  assert.equal(open.gated, false);
  await open.props.onPress();
  assert.deepEqual(h.handoffs, [['friend', h.target]]);
  assert.equal(
    h.buttons().find((button) => button.label === 'Accept friend invitation')?.props.disabled,
    true,
  );
});

test('native invitation accepts only on confirmation, shows progress and then Friends', async () => {
  const calls: unknown[] = [];
  let finish!: () => void;
  const h = invitation('android', {
    mutation: (...args: unknown[]) => {
      calls.push(args);
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    },
  });
  assert.equal(calls.length, 0);
  assert.equal(
    h.buttons().some((button) => button.label === 'Open in app'),
    false,
  );
  h.buttons()
    .find((button) => button.label === 'Accept friend invitation')!
    .props.onPress();
  assert.deepEqual(calls, [
    ['accept', { inviteId: h.target.id, token: h.target.token, confirm: true }],
  ]);
  assert.equal(h.buttons().find((button) => button.label === 'Connecting…')?.props.disabled, true);
  finish();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.ok(h.buttons().find((button) => button.label === 'Open Friends'));
});
