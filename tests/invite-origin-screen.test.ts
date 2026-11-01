import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
const code = transformSync(readFileSync('src/app/invite.tsx', 'utf8'), {
  loader: 'tsx',
  jsx: 'automatic',
  format: 'cjs',
}).code;
async function renderInvite(shareUrl: string) {
  let index = 0,
    calls = 0;
  const state: any[] = [],
    effects: (() => void)[] = [];
  const hooks = {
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
    useRef: (initial: unknown) => {
      const key = index++;
      return state[key] ?? (state[key] = { current: initial });
    },
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => void) => effects.push(fn),
  };
  const store = {
    ready: true,
    shared: true,
    readonly: true,
    shareUrl,
    createShared: async () => {
      calls++;
      throw Error('Unexpected creation');
    },
    createViewLink: async () => {
      calls++;
      throw Error('Unexpected link creation');
    },
  };
  const jsx = (type: unknown, props: any) => ({ type, props });
  const mocks: Record<string, unknown> = {
    'zustand/react/shallow': { useShallow: (select: unknown) => select },
    react: hooks,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/components/invite-dialog': { InviteDialog: 'Dialog' },
    '@/components/rising-sheet': { RisingSheet: 'Sheet' },
    '@/lib/store': { useStore: () => store },
    '@/lib/local-usage': { useLocalUsage: () => ({ record: () => {} }) },
    '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
    '@/lib/use-app-navigation': { useAppNavigation: () => ({ back: () => {} }) },
  };
  const module = { exports: {} as { default: () => any } };
  new Function('require', 'module', 'exports', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
  );
  module.exports.default();
  for (const effect of effects.splice(0)) effect();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  index = 0;
  return { props: module.exports.default().props.children.props, calls };
}
test('a direct Invite entry for an unavailable saved group shows recovery instead of an empty QR code', async () => {
  const { props, calls } = await renderInvite('');
  assert.equal(props.invite, undefined);
  assert.equal(props.busy, false);
  assert.match(props.error, /new invite/);
  assert.equal(calls, 0);
});
test('a valid view-only invite remains shareable without requesting edit access', async () => {
  const url = 'https://gaute.beer/join#view=view.' + 'a'.repeat(64) + '.' + 'v'.repeat(43);
  const { props, calls } = await renderInvite(url);
  assert.deepEqual(props.invite, { url, view: true });
  assert.equal(props.error, '');
  assert.equal(calls, 0);
});
