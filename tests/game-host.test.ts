import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { parseGameMessage, PROTOCOL } from '@gaute/games-sdk/protocol';

function host(act: () => Promise<any> = async () => ({ ok: true, version: 2 })) {
  let focus!: () => () => void;
  let hardware!: () => boolean;
  let frame: any;
  let removed = false;
  const sent: any[] = [];
  const jsx = (type: any, props: any) => {
    if (type === 'GameFrame') {
      frame = props;
      props.ref.current = { send: (message: any) => sent.push(message) };
    }
    return { type, props };
  };
  const mocks: Record<string, any> = {
    react: {
      useCallback: (fn: any) => fn,
      useEffect() {},
      useMemo: (fn: any) => fn(),
      useRef: (value: any) => ({ current: value }),
      useState: (value: any) => [value, () => {}],
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      View: 'View',
      Platform: { OS: 'android' },
      BackHandler: {
        addEventListener: (_: string, fn: typeof hardware) => {
          hardware = fn;
          return {
            remove() {
              removed = true;
            },
          };
        },
      },
    },
    'expo-haptics': { selectionAsync: async () => {} },
    'expo-router': {
      useFocusEffect: (fn: typeof focus) => {
        focus = fn;
      },
    },
    '@gaute/games-sdk/protocol': { PROTOCOL, parseGameMessage, THEME_COLORS: [] },
    '@gaute/games-sdk/document': { gameDocument: () => '<html></html>' },
    '@/lib/appearance': { useAppTheme: () => ({ isDark: true, colors: { radius: 12 } }) },
    '@/lib/language': { useTranslation: () => ({ language: 'en', t: (s: string) => s }) },
    '@/lib/gaute-context': { useGaute: () => ({ react() {} }) },
    './game-frame': { GameFrame: 'GameFrame' },
    './game-parts': { GameLoading: 'Loading', GameNotice: 'Notice' },
    'convex/values': { ConvexError: class extends Error {} },
  };
  const code = transformSync(readFileSync('src/components/game-host.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', code)(
    (name: string) => mocks[name] ?? {},
    module,
    module.exports,
  );
  module.exports.GameHost({
    snapshot: { version: 1, status: 'playing' },
    client: { script: '', style: '' },
    label: 'Synthetic game',
    act,
    controls: { back() {} },
  });
  return {
    sent,
    message: (data: any) => frame.onMessage({ gaute: PROTOCOL, ...data }),
    focus: () => focus(),
    hardware: () => hardware(),
    removed: () => removed,
  };
}

test('Android Back is delegated only after the game advertises its handler, and the listener is released on blur', () => {
  const h = host();
  const blur = h.focus();
  assert.equal(h.hardware(), false);
  h.message({ type: 'ready', backHandling: true });
  assert.equal(h.hardware(), true);
  assert.deepEqual(h.sent.at(-1), { gaute: PROTOCOL, type: 'back' });
  blur();
  assert.equal(h.removed(), true);
});

test('reloaded game documents cannot receive an older document action result', async () => {
  let complete!: (value: any) => void;
  const h = host(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  h.focus();
  h.message({ type: 'ready', backHandling: true });
  h.message({ type: 'act', id: 1, action: 'answer', payload: null });
  h.message({ type: 'ready', backHandling: true });
  complete({ ok: true, version: 2 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    h.sent.some((message) => message.type === 'result'),
    false,
  );
});

test('retained background games cannot send actions or invoke unadvertised host controls', async () => {
  let actions = 0;
  const h = host(async () => {
    actions++;
    return { ok: true };
  });
  const blur = h.focus();
  h.message({ type: 'ready', backHandling: true });
  h.message({ type: 'host-action', id: 1, action: 'end' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.sent.at(-1).ok, false);
  blur();
  h.message({ type: 'act', id: 2, action: 'answer', payload: null });
  assert.equal(actions, 0);
  assert.equal(h.sent.at(-1).ok, false);
});

test('haptic feedback does not consume the game action rate budget', async () => {
  let actions = 0;
  const h = host(async () => {
    actions++;
    return { ok: true, version: 2 };
  });
  h.focus();
  h.message({ type: 'ready', backHandling: true });
  for (let id = 1; id <= 6; id++) {
    h.message({ type: 'haptic', style: 'selection' });
    h.message({ type: 'act', id, action: 'answer', payload: null });
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(actions, 6);
  assert.ok(h.sent.filter((message) => message.type === 'result').every((message) => message.ok));
});
