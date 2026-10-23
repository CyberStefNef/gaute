import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

function fixture() {
  let enabled = false;
  let receive!: (enabled: boolean) => void;
  let resolve!: (enabled: boolean) => void;
  let reject!: (reason: Error) => void;
  let cleanup!: () => void;
  let removed = 0;
  const module = { exports: {} as { useMapScreenReader(): boolean } };
  const mocks: Record<string, unknown> = {
    react: {
      useState: () => [enabled, (value: boolean) => (enabled = value)],
      useEffect: (effect: () => () => void) => (cleanup = effect()),
    },
    'react-native': {
      AccessibilityInfo: {
        addEventListener: (event: string, callback: typeof receive) => {
          assert.equal(event, 'screenReaderChanged');
          receive = callback;
          return { remove: () => removed++ };
        },
        isScreenReaderEnabled: () =>
          new Promise<boolean>((yes, no) => {
            resolve = yes;
            reject = no;
          }),
      },
    },
  };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/lib/use-map-screen-reader.ts', 'utf8'), {
      loader: 'ts',
      format: 'cjs',
    }).code,
  )((id: string) => mocks[id], module, module.exports);
  module.exports.useMapScreenReader();
  return {
    event: (value: boolean) => receive(value),
    resolve: (value: boolean) => resolve(value),
    reject: () => reject(Error('unavailable')),
    cleanup: () => cleanup(),
    enabled: () => enabled,
    removed: () => removed,
  };
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('a newer screen-reader event wins over a late initial native result', async () => {
  const reader = fixture();
  reader.event(true);
  reader.resolve(false);
  await flush();
  assert.equal(reader.enabled(), true);
  reader.event(false);
  assert.equal(reader.enabled(), false);
  reader.cleanup();
  assert.equal(reader.removed(), 1);
});

test('an unavailable reader API retains accessible markers and ignores late results after unmount', async () => {
  const failed = fixture();
  failed.reject();
  await flush();
  assert.equal(failed.enabled(), true);
  failed.cleanup();
  const unmounted = fixture();
  unmounted.cleanup();
  unmounted.resolve(true);
  await flush();
  assert.equal(unmounted.enabled(), false);
  assert.equal(unmounted.removed(), 1);
});
