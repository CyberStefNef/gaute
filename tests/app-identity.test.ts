import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ExpoConfig } from 'expo/config';

function config(variant: string): ExpoConfig {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['--import', 'tsx', '-e', "console.log(JSON.stringify(require('./app.config.ts').default));"],
      { cwd: new URL('..', import.meta.url), env: { ...process.env, APP_VARIANT: variant } },
    ).toString(),
  );
}

test('production binaries, Play uploads and Android invite links use the Gaute identity', () => {
  const production = config('production');
  assert.equal(production.android?.package, 'dev.stef.gaute');
  assert.equal(production.ios?.bundleIdentifier, production.android.package);
  assert.equal(production.name, 'Gaute');
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.equal(workflow.match(/^          packageName: (\S+)$/m)?.[1], production.android.package);
  const links = JSON.parse(
    readFileSync(new URL('../public/.well-known/assetlinks.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(
    links.map((link: { target: { package_name: string } }) => link.target.package_name),
    [production.android.package],
  );
  assert.ok(links[0].relation.includes('delegate_permission/common.handle_all_urls'));
  assert.deepEqual(links[0].target.sha256_cert_fingerprints, [
    '3B:F2:66:2D:66:76:7C:89:6B:E8:A3:EC:9E:05:AC:DA:03:AB:C8:78:40:D2:E5:3D:34:81:A8:87:F9:8D:98:1D',
  ]);
});

test('development installs coexist with production on both platforms and avoid production OTA', () => {
  const production = config('production');
  const development = config('development');
  assert.equal(development.android?.package, 'dev.stef.gaute.dev');
  assert.equal(development.ios?.bundleIdentifier, development.android.package);
  assert.notEqual(development.ios?.bundleIdentifier, production.ios?.bundleIdentifier);
  assert.notEqual(development.android.package, production.android?.package);
  assert.notEqual(development.scheme, production.scheme);
  assert.equal(development.updates?.enabled, false);
  assert.deepEqual(development.android.intentFilters, []);
});

test('release signing uses only the Play upload identity', () => {
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const signingKey = (name: string) => {
    const step = workflow.split('      - name: ' + name + '\n')[1]?.split('\n      - name: ')[0];
    const key = step?.match(/signingKey: \$\{\{ secrets\.(\w+) \}\}/)?.[1];
    assert.ok(key, 'Missing signing credentials for ' + name);
    return key;
  };
  assert.equal(signingKey('Sign Google Play bundle'), 'PLAY_UPLOAD_SIGNING_KEY');
  assert.doesNotMatch(workflow, /name: Sign APK|secrets\.ANDROID_SIGNING_KEY/);
  const eas = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8'));
  assert.equal(eas.build.production.credentialsSource, 'remote');
  for (const profile of ['development', 'preview'])
    assert.equal(eas.build[profile].credentialsSource, 'local');
});
