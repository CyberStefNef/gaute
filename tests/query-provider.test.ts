import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { QueryClient, onlineManager } from '@tanstack/react-query';

function initializeWeb(online: boolean) {
  const source = new URL('../src/lib/query-provider.tsx', import.meta.url);
  const require = createRequire(source);
  const module = { exports: {} };
  const code = transformSync(readFileSync(source, 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  new Function('require', 'module', 'exports', 'navigator', code)(
    (id: string) => {
      if (id === 'react-native') return { Platform: { OS: 'web' } };
      if (id === 'expo-network') return {};
      return require(id);
    },
    module,
    module.exports,
    { onLine: online },
  );
}

test('a browser starting offline pauses its first query and resumes it on reconnect', async (t) => {
  const previous = onlineManager.isOnline();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  t.after(() => {
    client.unmount();
    client.clear();
    onlineManager.setOnline(previous);
  });
  onlineManager.setOnline(true);
  initializeWeb(false);
  client.mount();
  let requests = 0;
  const key = ['offline-web-start'];
  const result = client.fetchQuery({
    queryKey: key,
    queryFn: async () => {
      requests++;
      return 'prices';
    },
  });
  void result.catch(() => {});
  assert.equal(requests, 0);
  assert.equal(client.getQueryState(key)?.fetchStatus, 'paused');
  onlineManager.setOnline(true);
  assert.equal(await result, 'prices');
  assert.equal(requests, 1);
});

test('a browser starting online clears an earlier offline signal before querying', async (t) => {
  const previous = onlineManager.isOnline();
  t.after(() => onlineManager.setOnline(previous));
  onlineManager.setOnline(false);
  initializeWeb(true);
  assert.equal(onlineManager.isOnline(), true);
});
