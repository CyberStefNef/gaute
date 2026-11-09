import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const url = 'https://gaute.beer/friend-invite#id=test-invite&token=test-token';
const title = 'Friend invitation on Gaute';
const message = 'Add me as a friend on Gaute!';

function sharing(platform: string, supported = true) {
  const calls: Record<string, string>[] = [];
  const share = async (payload: Record<string, string>) => {
    calls.push(payload);
  };
  const module = {
    exports: {} as {
      shareLink: (url: string, title?: string, message?: string) => Promise<boolean>;
    },
  };
  const code = transformSync(readFileSync('src/lib/link-actions.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  new Function('require', 'module', 'exports', 'navigator', code)(
    (id: string) => {
      if (id === 'react-native') return { Platform: { OS: platform }, Share: { share } };
      if (id === './social-links')
        return { nativeSocialInviteLink: () => 'gaute:///friend-invite?claim=synthetic' };
      assert.equal(id, './app-links');
      return { nativeQueueLink: (value: string) => value };
    },
    module,
    module.exports,
    supported ? { share } : {},
  );
  return { calls, shareLink: module.exports.shareLink };
}

for (const platform of ['web', 'ios', 'android']) {
  test(`${platform} shares the friend invitation explanation and its link exactly once`, async () => {
    const h = sharing(platform);
    assert.equal(await h.shareLink(url, title, message), true);
    assert.deepEqual(h.calls, [
      platform === 'web'
        ? { title, text: `${message}\n\n${url}` }
        : { message: `${message}\n\n${url}`, title },
    ]);
    assert.equal(JSON.stringify(h.calls[0]).split(url).length - 1, 1);
  });

  test(`${platform} preserves existing link-only sharing callers`, async () => {
    const h = sharing(platform);
    assert.equal(await h.shareLink(url, title), true);
    assert.deepEqual(h.calls, [platform === 'android' ? { message: url, title } : { url, title }]);
  });
}

test('a browser without sharing reports the need for the clipboard fallback', async () => {
  const h = sharing('web', false);
  assert.equal(await h.shareLink(url, title, message), false);
  assert.deepEqual(h.calls, []);
});
