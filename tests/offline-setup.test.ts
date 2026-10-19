import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const source = transformSync(readFileSync('src/components/offline-setup.web.tsx', 'utf8'), {
  loader: 'tsx',
  format: 'cjs',
}).code;

function mount({ development = false, loaded = true, secure = true, supported = true } = {}) {
  const registrations: { url: string; updateViaCache: string }[] = [];
  const listeners = new Map<string, () => void>();
  let cleanup: (() => void) | undefined;
  const exports = { OfflineSetup: () => {} };
  const module = { exports };
  vm.runInNewContext(source, {
    exports,
    module,
    __DEV__: development,
    require: (name: string) => {
      assert.equal(name, 'react');
      return {
        useEffect: (effect: () => (() => void) | undefined) => {
          cleanup = effect();
        },
      };
    },
    window: {
      isSecureContext: secure,
      addEventListener: (name: string, handler: () => void) => listeners.set(name, handler),
      removeEventListener: (name: string, handler: () => void) => {
        if (listeners.get(name) === handler) listeners.delete(name);
      },
    },
    document: { readyState: loaded ? 'complete' : 'loading' },
    navigator: supported
      ? {
          serviceWorker: {
            register: (url: string, options: { updateViaCache: string }) => {
              registrations.push({ url, ...options });
              return Promise.resolve({});
            },
          },
        }
      : {},
    console,
  });
  module.exports.OfflineSetup();
  return { registrations, listeners, unmount: () => cleanup?.() };
}

test('development never requests the generated worker, including on secure localhost', () => {
  const app = mount({ development: true });
  assert.equal(app.registrations.length, 0);
  assert.equal(app.listeners.size, 0);
});

test('production registers after load and also when the app mounts after load', () => {
  const beforeLoad = mount({ loaded: false });
  assert.equal(beforeLoad.registrations.length, 0);
  beforeLoad.listeners.get('load')!();
  assert.deepEqual(beforeLoad.registrations, [{ url: '/sw.js', updateViaCache: 'none' }]);
  beforeLoad.unmount();
  assert.equal(beforeLoad.listeners.size, 0);
  assert.deepEqual(mount().registrations, [{ url: '/sw.js', updateViaCache: 'none' }]);
});

test('unmount cancels pending registration and unsupported browsers do not attempt it', () => {
  const app = mount({ loaded: false });
  app.unmount();
  assert.equal(app.listeners.size, 0);
  assert.equal(app.registrations.length, 0);
  assert.equal(mount({ secure: false }).registrations.length, 0);
  assert.equal(mount({ supported: false }).registrations.length, 0);
});
