import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import React from 'react';

const code = transformSync(readFileSync('src/components/lazy-feature.tsx', 'utf8'), {
  loader: 'tsx',
  jsx: 'automatic',
  format: 'cjs',
}).code;
const mocks: Record<string, unknown> = {
  react: React,
  'react/jsx-runtime': { jsx: (type: unknown, props: any) => ({ type, props }) },
  'react-native': { View: 'View' },
  '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
  './screen': { EmptyState: 'EmptyState' },
  './ui/button': { Button: 'Button' },
  './ui/text': { Text: 'Text' },
};
const module = { exports: {} as any };
new Function('require', 'module', 'exports', code)(
  (name: string) => {
    assert.ok(name in mocks, name);
    return mocks[name];
  },
  module,
  module.exports,
);
const { retryableLazy, LazyFeatureBoundary } = module.exports;

/** Resolve a rendered React.lazy element the way React does while rendering. */
async function resolveLazy(element: { type: any }) {
  const lazy = element.type;
  for (let attempt = 0; attempt < 5; attempt++)
    try {
      return lazy._init(lazy._payload);
    } catch (thrown) {
      // Pending: React suspends on the thrown thenable and renders again later.
      if (thrown && typeof (thrown as Promise<unknown>).then === 'function')
        await (thrown as Promise<unknown>).then(
          () => {},
          () => {},
        );
      else throw thrown;
    }
  assert.fail('lazy component did not settle');
}

test('a lazy feature whose download failed downloads again after Retry', async () => {
  const Feature = () => null;
  let downloads = 0;
  const Lazy = retryableLazy(async () => {
    if (++downloads === 1) throw new Error('Loading chunk map-views failed');
    return { default: Feature };
  });
  await assert.rejects(resolveLazy(Lazy({})), /Loading chunk map-views failed/);
  // Plain React.lazy keeps the failure: the same element fails again, no download.
  await assert.rejects(resolveLazy(Lazy({})), /Loading chunk/);
  assert.equal(downloads, 1);
  Lazy.reset();
  assert.equal(await resolveLazy(Lazy({})), Feature);
  assert.equal(downloads, 2);
  // A loaded feature is kept: Retry elsewhere never downloads it again.
  Lazy.reset();
  assert.equal(await resolveLazy(Lazy({})), Feature);
  assert.equal(downloads, 2);
});

test('the feature boundary shows Retry in place and renders the feature again after it', () => {
  let retries = 0;
  const children = { type: 'Map' };
  const boundary = new LazyFeatureBoundary({ retry: () => retries++, children });
  boundary.setState = (update: object) => Object.assign(boundary.state, update);
  assert.equal(boundary.render(), children);
  const originalError = console.error;
  console.error = () => {};
  try {
    boundary.componentDidCatch(new Error('Loading chunk failed'));
  } finally {
    console.error = originalError;
  }
  Object.assign(boundary.state, LazyFeatureBoundary.getDerivedStateFromError());
  const failed = boundary.render();
  assert.notEqual(failed, children, 'the failure stays inside the feature area');
  failed.props.onRetry();
  assert.equal(retries, 1, 'Retry restarts the download');
  assert.equal(boundary.render(), children);
});
