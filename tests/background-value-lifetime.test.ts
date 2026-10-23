import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function pending() {
  let resolve!: (value: string[]) => void;
  let reject!: (error: Error) => void;
  let signal!: AbortSignal;
  const promise = new Promise<string[]>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return {
    load(next: AbortSignal) {
      signal = next;
      return promise;
    },
    resolve: (value: string[]) => resolve(value),
    reject: (error: Error) => reject(error),
    get signal() {
      return signal;
    },
  };
}
function mount(load: (signal: AbortSignal) => Promise<string[]>) {
  const hooks: { value: any }[] = [];
  let index = 0;
  let effect!: () => () => void;
  let cleanup: (() => void) | undefined;
  let current = load;
  let transitions = 0;
  const react = {
    useState(initial: unknown) {
      const slot = index++;
      hooks[slot] ??= { value: initial };
      return [
        hooks[slot].value,
        (next: any) => {
          hooks[slot].value = typeof next === 'function' ? next(hooks[slot].value) : next;
        },
      ];
    },
    useCallback: (fn: unknown) => fn,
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
  return {
    render(next = current) {
      index = 0;
      current = next;
      return module.exports.useBackgroundValue(current, ['cached']);
    },
    start() {
      cleanup?.();
      cleanup = effect();
    },
    unmount() {
      cleanup?.();
    },
    get transitions() {
      return transitions;
    },
  };
}
const view = ({ value, pending, error }: any) => ({ value, pending, error });

test('background projections preserve usable data and discard superseded and unmounted results', async () => {
  const first = pending(),
    second = pending(),
    third = pending();
  const app = mount(first.load);
  assert.deepEqual(view(app.render()), { value: ['cached'], pending: true, error: undefined });
  app.start();
  await flush();
  app.render(second.load);
  app.start();
  await flush();
  assert.equal(first.signal.aborted, true);
  second.resolve(['latest']);
  await flush();
  assert.deepEqual(view(app.render()), { value: ['latest'], pending: false, error: undefined });
  first.resolve(['stale']);
  await flush();
  assert.deepEqual(view(app.render()), { value: ['latest'], pending: false, error: undefined });
  assert.deepEqual(view(app.render(third.load)), {
    value: ['latest'],
    pending: true,
    error: undefined,
  });
  app.start();
  await flush();
  app.unmount();
  third.resolve(['unmounted']);
  await flush();
  assert.deepEqual(view(app.render()), { value: ['latest'], pending: true, error: undefined });
  assert.equal(app.transitions, 1);
});

test('a failed projection retains usable values and retry clears the error while preparing new results', async () => {
  const attempts = [pending(), pending()];
  let attempt = 0;
  const load = (signal: AbortSignal) => attempts[attempt++].load(signal);
  const app = mount(load);
  app.render();
  app.start();
  await flush();
  const error = new Error('Native preparation failed');
  attempts[0].reject(error);
  await flush();
  const failed = app.render();
  assert.deepEqual(view(failed), { value: ['cached'], pending: false, error });
  failed.retry();
  assert.deepEqual(view(app.render()), { value: ['cached'], pending: true, error: undefined });
  app.start();
  await flush();
  attempts[1].resolve(['recovered']);
  await flush();
  assert.deepEqual(view(app.render()), { value: ['recovered'], pending: false, error: undefined });
  app.unmount();
});

test('synchronous preparation errors are exposed, and an unmounted job never starts', async () => {
  const error = new Error('Cannot prepare');
  const app = mount(() => {
    throw error;
  });
  app.render();
  app.start();
  await flush();
  assert.equal(app.render().error, error);
  app.unmount();
  let started = false;
  const cancelled = mount(async () => {
    started = true;
    return [];
  });
  cancelled.render();
  cancelled.start();
  cancelled.unmount();
  await flush();
  assert.equal(started, false);
});
