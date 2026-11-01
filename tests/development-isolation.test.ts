import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function inspect(env: Record<string, string>) {
  return spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `import loadedConfig from './app.config.ts';
       import {SHARED_BASE_URL,parseInvite} from './src/lib/shared-protocol.ts';
       import {nativeQueueLink,nativeSystemPath} from './src/lib/app-links.ts';
       import {scannedInviteTarget} from './src/lib/scan-invite.ts';
       const config=loadedConfig.default??loadedConfig;
       const invite=SHARED_BASE_URL+'/join#session='+'t'.repeat(43);
       const native=nativeQueueLink(invite);
       console.log(JSON.stringify({name:config.name,id:config.android.package,
         googleServicesFile:config.android.googleServicesFile,
         api:config.extra.apiUrl,updates:config.updates.enabled,
         intentFilters:config.android.intentFilters,origin:SHARED_BASE_URL,
         native,parsed:parseInvite(native),path:nativeSystemPath(native),
         scan:scannedInviteTarget(native)}));`,
    ],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 15000,
      env: {
        NODE_ENV: process.env.NODE_ENV || 'test',
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) => !/^(APP_VARIANT|EXPO_PUBLIC_|GAUTE_)/.test(key),
          ),
        ),
        ...env,
      },
    },
  );
}

test('native preview catalogue and invitations stay on the isolated origin and development app', () => {
  const origin = 'https://phone-test.example';
  const result = inspect({
    APP_VARIANT: 'development',
    EXPO_PUBLIC_PREVIEW: '1',
    EXPO_PUBLIC_CONVEX_URL: origin,
    GOOGLE_SERVICES_JSON: './production-client.json',
    GAUTE_DEV_GOOGLE_SERVICES_JSON: './development-client.json',
  });
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout);
  assert.equal(value.name, 'Gaute Dev');
  assert.equal(value.googleServicesFile, './development-client.json');
  assert.equal(value.id, 'dev.stef.gaute.dev');
  assert.equal(value.api, origin);
  assert.equal(value.origin, origin);
  assert.equal(value.updates, false);
  assert.deepEqual(value.intentFilters, []);
  assert.match(value.native, /^gaute-dev:\/\/\/join\?/);
  assert.equal(value.parsed.baseUrl, origin);
  assert.equal(value.path, '/join?session=' + 't'.repeat(43));
  assert.deepEqual(value.scan, { pathname: '/join', params: { session: 't'.repeat(43) } });
});

test('production keeps its public catalogue, invites, native scheme and app links', () => {
  const result = inspect({
    APP_VARIANT: 'production',
    EXPO_PUBLIC_CONVEX_URL: 'https://phone-test.example',
    GOOGLE_SERVICES_JSON: './production-client.json',
    GAUTE_DEV_GOOGLE_SERVICES_JSON: './development-client.json',
  });
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout);
  assert.equal(value.id, 'dev.stef.gaute');
  assert.equal(value.googleServicesFile, './production-client.json');
  assert.equal(value.api, 'https://gaute.beer');
  assert.equal(value.origin, 'https://gaute.beer');
  assert.equal(value.updates, true);
  assert.equal(value.intentFilters[0].data[0].host, 'gaute.beer');
  assert.match(value.native, /^gaute:\/\/\/join\?/);
});

test('native preview without an isolated backend fails before falling back to production', () => {
  const result = inspect({ APP_VARIANT: 'development', EXPO_PUBLIC_PREVIEW: '1' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /requires its isolated backend URL/);
});
