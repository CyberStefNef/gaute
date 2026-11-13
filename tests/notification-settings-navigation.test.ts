import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function redirect(groupId?: string) {
  let effect: (() => void | (() => void)) | undefined;
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  const opened: string[] = [];
  const destinations: unknown[][] = [];
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const mocks: Record<string, unknown> = {
    react: {
      useState: () => ['', () => {}],
      useEffect: (next: typeof effect) => {
        effect = next;
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'expo-router': { useLocalSearchParams: () => ({ groupId }) },
    '@/lib/use-app-navigation': {
      useAppNavigation: () => ({ open: (...args: unknown[]) => destinations.push(args) }),
    },
    '@/lib/store': {
      useStore: (select: (state: unknown) => unknown) =>
        select({
          ready: true,
          openNotificationGroup: (id: string) => {
            opened.push(id);
            return pending;
          },
        }),
    },
    '@/lib/language': { useTranslation: () => ({ t: (key: string) => key }) },
    '@/components/screen': { Screen: 'Screen', ScreenHeader: 'Header', ScreenScroll: 'Scroll' },
    '@/components/ui/text': { Text: 'Text' },
  };
  const code = transformSync(readFileSync('src/app/notifications.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module: any = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (!(id in mocks)) throw Error(id);
      return mocks[id];
    },
    module,
    module.exports,
  );
  module.exports.default();
  const cleanup = effect?.();
  return { opened, destinations, resolve, cleanup };
}

test('legacy alert settings replace themselves with the single preferences screen', () => {
  const view = redirect();
  assert.deepEqual(view.opened, []);
  assert.deepEqual(view.destinations, [['/social-notifications', 'replace']]);
});

test('push links open their group before replacing the route with the Inbox', async () => {
  const view = redirect('synthetic-group');
  assert.deepEqual(view.opened, ['synthetic-group']);
  assert.deepEqual(view.destinations, []);
  view.resolve();
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(view.destinations, [['/social-inbox', 'replace']]);
});

test('leaving a pending push link prevents a late navigation', async () => {
  const view = redirect('synthetic-group');
  view.cleanup?.();
  view.resolve();
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(view.destinations, []);
});
