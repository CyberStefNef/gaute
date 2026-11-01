import { createContext, runInContext } from 'node:vm';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { transformSync } from 'esbuild';
import type * as Edits from '../../src/lib/private-local-edits';
import type * as Coordination from '../../src/lib/private-local-coordination';
import type * as Versions from '../../src/lib/private-recovery-versions';
import type { favoritePlacesStore } from '../../src/lib/favorite-places';
import type { identityStorageLock } from '../../src/lib/identity-storage-lock';

// Every realm evaluates its own production helper/coordinator modules and the
// actual web lock implementation. Only durable storage and the LockManager are
// shared, exactly as separate same-origin browser documents share them.
export function webLocks() {
  const tails = new Map<string, Promise<unknown>>();
  const requests: string[] = [];
  return {
    requests,
    async request<T>(name: string, work: () => Promise<T>): Promise<T> {
      requests.push(name);
      const previous = tails.get(name) ?? Promise.resolve();
      const result = previous.catch(() => {}).then(work);
      tails.set(name, result);
      try {
        return await result;
      } finally {
        if (tails.get(name) === result) tails.delete(name);
      }
    },
  };
}
export function privateRealm(locks: ReturnType<typeof webLocks>) {
  const context = createContext({
    navigator: { locks },
    process: { env: {} },
    URL,
    TextEncoder,
    structuredClone,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  const modules = new Map<string, any>();
  function evaluate(code: string, require: (name: string) => unknown, module: any) {
    runInContext(`(function(require,module,exports){${code}\n})`, context)(
      require,
      module,
      module.exports,
    );
  }
  function load(file: string): any {
    const path = resolve(file);
    if (modules.has(path)) return modules.get(path).exports;
    const module = { exports: {} };
    modules.set(path, module);
    const require = createRequire(path);
    const code = transformSync(readFileSync(path, 'utf8'), { loader: 'ts', format: 'cjs' }).code;
    evaluate(
      code,
      (name) => {
        if (name === './identity-storage-lock') return load('src/lib/identity-storage-lock.web.ts');
        if (name.startsWith('./private-')) return load(resolve(path, '..', name + '.ts'));
        return require(name);
      },
      module,
    );
    return module.exports;
  }
  return {
    edits: load('src/lib/private-local-edits.ts') as typeof Edits,
    coordination: load('src/lib/private-local-coordination.ts') as typeof Coordination,
    versions: load('src/lib/private-recovery-versions.ts') as typeof Versions,
    lock: (
      load('src/lib/identity-storage-lock.web.ts') as {
        identityStorageLock: typeof identityStorageLock;
      }
    ).identityStorageLock,
    favorites: (
      load('src/lib/favorite-places.ts') as { favoritePlacesStore: typeof favoritePlacesStore }
    ).favoritePlacesStore,
    evaluate,
  };
}
