import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

test('background projections preserve usable data and discard superseded and unmounted results', async () => {
  let state: any;
  let effect!: () => () => void;
  let transitions = 0;
  const react = {
    useState(initial: unknown) {
      state ??= initial;
      return [state, (next: any) => (state = typeof next === 'function' ? next(state) : next)];
    },
    useEffect(next: typeof effect) {
      effect = next;
    },
    startTransition(work: () => void) {
      transitions++;
      work();
    },
  };
  const module = { exports: {} as any };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/lib/use-background-value.ts', 'utf8'), {
      loader: 'ts',
      format: 'cjs',
    }).code,
  )(
    (id: string) => {
      assert.equal(id, 'react');
      return react;
    },
    module,
    module.exports,
  );
  function pending() {
    let resolve!: (value: string[]) => void;
    let signal!: AbortSignal;
    const promise = new Promise<string[]>((done) => (resolve = done));
    return {
      load(next: AbortSignal) {
        signal = next;
        return promise;
      },
      resolve: (value: string[]) => resolve(value),
      get signal() {
        return signal;
      },
    };
  }
  const first = pending(),
    second = pending(),
    third = pending();
  const render = (job: ReturnType<typeof pending>) =>
    module.exports.useBackgroundValue(job.load, ['cached']);
  assert.deepEqual(render(first), { value: ['cached'], pending: true });
  const cancelFirst = effect();
  cancelFirst();
  render(second);
  const cancelSecond = effect();
  assert.equal(first.signal.aborted, true);
  second.resolve(['latest']);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(render(second), { value: ['latest'], pending: false });
  first.resolve(['stale']);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(render(second), { value: ['latest'], pending: false });
  cancelSecond();
  assert.deepEqual(render(third), { value: ['latest'], pending: true });
  const unmount = effect();
  unmount();
  third.resolve(['unmounted']);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(render(third), { value: ['latest'], pending: true });
  assert.equal(transitions, 1);
});
