import { execFileSync } from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  renameSync,
  existsSync,
} from 'node:fs';
import { createHash, randomUUID, sign, createPublicKey, X509Certificate } from 'node:crypto';
import path from 'node:path';
import { compatibleAndroidRuntimes } from './deploy/android-runtime-compatibility.mjs';
const platformArgument = process.argv.indexOf('--platform');
const selected = platformArgument < 0 ? 'all' : process.argv[platformArgument + 1];
if (!['all', 'android', 'ios'].includes(selected))
  throw new Error('Use --platform android, ios or all');
const platforms = selected === 'all' ? ['android', 'ios'] : [selected];
if (!process.argv.includes('--skip-export'))
  execFileSync(
    'npx',
    [
      'expo',
      'export',
      '--clear',
      ...platforms.flatMap((platform) => ['--platform', platform]),
      '--max-workers',
      '2',
      '--output-dir',
      'dist-update',
    ],
    { stdio: 'inherit', env: { ...process.env, CI: '1', NODE_ENV: 'production' } },
  );
const expoClient = JSON.parse(
  execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production' },
  }),
);
const metadata = JSON.parse(readFileSync('dist-update/metadata.json', 'utf8'));
mkdirSync('updates/assets', { recursive: true });
const origin = 'https://gaute.beer';
function asset(p: string, ext?: string, launch = false) {
  const bytes = readFileSync(path.join('dist-update', p));
  const hash = createHash('sha256').update(bytes).digest('base64url');
  const key = launch ? hash : path.basename(p).replace(/\.[^.]+$/, '');
  const suffix = launch ? (p.endsWith('.hbc') ? '.hbc' : '.js') : ext ? '.' + ext : path.extname(p);
  const name = hash + suffix;
  copyFileSync(path.join('dist-update', p), path.join('updates/assets', name));
  return {
    key,
    hash,
    contentType: launch
      ? 'application/javascript'
      : ext === 'png'
        ? 'image/png'
        : ext === 'ttf'
          ? 'font/ttf'
          : 'application/octet-stream',
    ...(launch ? {} : { fileExtension: suffix }),
    url: origin + '/assets/' + name,
  };
}
for (const platformName of platforms) {
  const platform = metadata.fileMetadata?.[platformName];
  if (!platform?.bundle || !Array.isArray(platform.assets))
    throw new Error(`Missing ${platformName} export metadata`);
  // Check native utilities and both palettes before signing either platform.
  const bundleBytes = readFileSync(path.join('dist-update', platform.bundle));
  if (
    !['--color-background', 'bg-background', '#FAF8FC', '#151019'].every((value) =>
      bundleBytes.includes(Buffer.from(value)),
    )
  )
    throw new Error(
      `Native theme styles are missing from the ${platformName} bundle; update was not signed.`,
    );
  const platformRoot = platformName === 'ios' ? 'updates/ios' : 'updates';
  // Use the same SDK resolver as prebuild; never put a policy object in a manifest.
  const { runtimeVersion } = JSON.parse(
    execFileSync(
      'npx',
      [
        'expo-updates',
        'runtimeversion:resolve',
        '--platform',
        platformName,
        '--workflow',
        'managed',
      ],
      { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' } },
    ),
  );
  const expectedRuntime =
    platformName === 'ios'
      ? process.env.GAUTE_IOS_RUNTIME_VERSION
      : process.env.GAUTE_RUNTIME_VERSION;
  if (expectedRuntime && runtimeVersion !== expectedRuntime)
    throw new Error(`${platformName} native fingerprint changed while preparing the update`);
  if (typeof runtimeVersion !== 'string' || !/^[-a-zA-Z0-9_.]+$/.test(runtimeVersion))
    throw new Error('A concrete runtime version is required');
  const compatibleRuntimeVersions =
    platformName === 'android'
      ? compatibleAndroidRuntimes(runtimeVersion, expoClient.android?.package)
      : [];
  const currentManifest = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    runtimeVersion,
    launchAsset: asset(platform.bundle, undefined, true),
    assets: platform.assets.map((a: { path: string; ext: string }) => asset(a.path, a.ext)),
    metadata: {
      channel: 'production',
      platform: platformName,
    },
    extra: {
      expoClient: { ...expoClient, runtimeVersion },
      ...(compatibleRuntimeVersions.length ? { compatibleRuntimeVersions } : {}),
    },
  };
  const manifest = JSON.stringify(currentManifest);
  const key = readFileSync(
    process.env.GAUTE_UPDATE_KEY ||
      (() => {
        throw new Error('Set GAUTE_UPDATE_KEY to the update signing key file');
      })(),
  );
  const certificate = new X509Certificate(readFileSync('certificates/update-certificate.pem'));
  if (!certificate.publicKey.equals(createPublicKey(key)))
    throw new Error('Update key does not match the trusted certificate');
  const signature = sign('RSA-SHA256', Buffer.from(manifest), key).toString('base64');
  mkdirSync(path.join(platformRoot, 'runtimes'), { recursive: true });
  if (existsSync(path.join(platformRoot, 'current.json'))) {
    const previous = JSON.parse(readFileSync(path.join(platformRoot, 'current.json'), 'utf8'));
    const previousRuntime = JSON.parse(previous.manifest).runtimeVersion;
    if (typeof previousRuntime === 'string' && /^[-a-zA-Z0-9_.]+$/.test(previousRuntime))
      writeFileSync(
        path.join(platformRoot, 'runtimes', previousRuntime + '.json'),
        JSON.stringify(previous),
      );
  }
  const payload = JSON.stringify({ manifest, signature });
  for (const compatibleRuntime of compatibleRuntimeVersions) {
    const aliasManifest = JSON.stringify({
      ...currentManifest,
      id: randomUUID(),
      runtimeVersion: compatibleRuntime,
      metadata: {
        channel: 'production',
        platform: platformName,
        compatibleNativeRuntimeVersion: runtimeVersion,
      },
      extra: { expoClient: { ...expoClient, runtimeVersion: compatibleRuntime } },
    });
    const aliasPayload = JSON.stringify({
      manifest: aliasManifest,
      signature: sign('RSA-SHA256', Buffer.from(aliasManifest), key).toString('base64'),
    });
    const destination = path.join(platformRoot, 'runtimes', compatibleRuntime);
    writeFileSync(destination + '.tmp', aliasPayload);
    renameSync(destination + '.tmp', destination + '.json');
    console.log(`Signed audited ${platformName} OTA prepared:`, JSON.parse(aliasManifest).id);
  }
  writeFileSync(path.join(platformRoot, 'runtimes', runtimeVersion + '.tmp'), payload);
  renameSync(
    path.join(platformRoot, 'runtimes', runtimeVersion + '.tmp'),
    path.join(platformRoot, 'runtimes', runtimeVersion + '.json'),
  );
  writeFileSync(path.join(platformRoot, 'current.tmp'), payload);
  renameSync(path.join(platformRoot, 'current.tmp'), path.join(platformRoot, 'current.json'));
  console.log(`Signed ${platformName} OTA prepared:`, JSON.parse(manifest).id);
}
