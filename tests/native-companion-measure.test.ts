import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { SurfaceRegistry, type SurfaceBatch } from '@gaute/companion-engine';
import type {
  NativeSurfaceRef,
  SurfaceMeasurement,
} from '../packages/companion-engine/src/measure';

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function nativeMeasurements() {
  let ui = false;
  const queuedUI: (() => void)[] = [];
  const queuedRN: (() => void)[] = [];
  const measured: number[] = [];
  const source = new URL('../packages/companion-engine/src/measure.ts', import.meta.url);
  const module = {
    exports: {} as {
      measureSurfaceBatch(
        sources: readonly NativeSurfaceRef[],
        signal?: AbortSignal,
      ): Promise<(SurfaceMeasurement | undefined)[]>;
    },
  };
  const mocks: Record<string, unknown> = {
    'react-native-worklets': {
      scheduleOnUI: (callback: () => void) => queuedUI.push(callback),
      scheduleOnRN: (callback: (...args: any[]) => void, ...args: any[]) =>
        queuedRN.push(() => callback(...args)),
    },
    'react-native-reanimated': {
      measure: (ref: { id: number }) => {
        assert.ok(ui);
        measured.push(ref.id);
        if (ref.id < 0) throw new Error('View was detached');
        return { pageX: 20, pageY: 100 + ref.id, width: 300, height: 100 };
      },
    },
  };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), { loader: 'ts', format: 'cjs' }).code,
  )((id: string) => mocks[id], module, module.exports);
  return {
    read: module.exports.measureSurfaceBatch,
    queuedUI,
    measured,
    runUI() {
      ui = true;
      try {
        queuedUI.shift()?.();
      } finally {
        ui = false;
      }
    },
    async runRN() {
      while (queuedRN.length) queuedRN.shift()!();
      await flush();
    },
  };
}
const surface = (id: number) => ({ ref: { id }, scroll: null }) as unknown as NativeSurfaceRef;

test('repeated timeouts leave one native job and discard cancelled requests before UI resumes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const native = nativeMeasurements();
  const registry = new SurfaceRegistry();
  const batch: SurfaceBatch = async (_sources, signal) =>
    (await native.read([surface(1)], signal)).map((value) =>
      value ? { id: 'card', rect: value.rect } : undefined,
    );
  registry.register({ scope: () => 'list', batch, measure: () => undefined });
  for (let i = 0; i < 250; i++) {
    const pending = registry.read('list', 10);
    await flush();
    assert.equal(native.queuedUI.length, 1);
    t.mock.timers.tick(10);
    await flush();
    assert.deepEqual(await pending, []);
  }
  assert.deepEqual(native.measured, []);
  const current = registry.read('list', 10);
  await flush();
  native.runUI();
  assert.equal(native.queuedUI.length, 0, 'Wait for the RN return before posting another UI job');
  await native.runRN();
  assert.equal(native.queuedUI.length, 1, 'Only the still-live request can follow the old job');
  native.runUI();
  await native.runRN();
  assert.deepEqual(
    (await current).map(({ id }) => id),
    ['card'],
  );
  assert.equal(native.measured.length, 2, 'The 249 cancelled queued batches never execute');
  assert.equal(native.queuedUI.length, 0);
});

test('live measurements from different owners retain their own results in order', async () => {
  const native = nativeMeasurements();
  const first = native.read([surface(10)]);
  const second = native.read([surface(20)]);
  assert.equal(native.queuedUI.length, 1);
  native.runUI();
  await native.runRN();
  assert.equal((await first)[0]?.rect.top, 110);
  assert.equal(native.queuedUI.length, 1);
  native.runUI();
  await native.runRN();
  assert.equal((await second)[0]?.rect.top, 120);
  assert.deepEqual(native.measured, [10, 20]);
});

test('aborted requests and detached views cannot strand the measurement queue', async () => {
  const native = nativeMeasurements();
  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual(await native.read([surface(1)], aborted.signal), []);
  assert.equal(native.queuedUI.length, 0);
  const first = native.read([surface(-1), surface(2)]);
  const cancelled = new AbortController();
  const stale = native.read([surface(3)], cancelled.signal);
  const next = native.read([surface(4)]);
  cancelled.abort();
  assert.deepEqual(await stale, []);
  native.runUI();
  await native.runRN();
  assert.equal((await first)[0], undefined);
  assert.equal((await first)[1]?.rect.top, 102);
  native.runUI();
  await native.runRN();
  assert.equal((await next)[0]?.rect.top, 104);
  assert.deepEqual(native.measured, [-1, 2, 4]);
});
