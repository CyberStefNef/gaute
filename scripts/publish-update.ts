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
if (!process.argv.includes('--skip-export'))
  execFileSync(
    'npx',
    ['expo', 'export', '--clear', '--platform', 'android', '--output-dir', 'dist-update'],
    { stdio: 'inherit', env: { ...process.env, CI: '1', NODE_ENV: 'production' } },
  );
const expoClient = JSON.parse(
  execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production' },
  }),
);
const metadata = JSON.parse(readFileSync('dist-update/metadata.json', 'utf8'));
const platform = metadata.fileMetadata.android;
// Check the compiled Uniwind utilities and both palettes in the actual bundle
// before signing; a successful Metro export alone does not prove styles exist.
const bundleBytes = readFileSync(path.join('dist-update', platform.bundle));
if (
  !['--color-background', 'bg-background', '#FAF8FC', '#151019'].every((value) =>
    bundleBytes.includes(Buffer.from(value)),
  )
)
  throw new Error(
    'Native theme styles are missing from the Android bundle; update was not signed.',
  );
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
// Use the same SDK resolver as prebuild; never put a policy object in a manifest.
const { runtimeVersion } = JSON.parse(
  execFileSync(
    'npx',
    ['expo-updates', 'runtimeversion:resolve', '--platform', 'android', '--workflow', 'managed'],
    { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' } },
  ),
);
if (process.env.GAUTE_RUNTIME_VERSION && runtimeVersion !== process.env.GAUTE_RUNTIME_VERSION)
  throw new Error('Native fingerprint changed while preparing the update');
expoClient.runtimeVersion = runtimeVersion;
if (typeof runtimeVersion !== 'string' || !/^[-a-zA-Z0-9_.]+$/.test(runtimeVersion))
  throw new Error('A concrete runtime version is required');
const manifest = JSON.stringify({
  id: randomUUID(),
  createdAt: new Date().toISOString(),
  runtimeVersion,
  launchAsset: asset(platform.bundle, undefined, true),
  assets: platform.assets.map((a: { path: string; ext: string }) => asset(a.path, a.ext)),
  metadata: { channel: 'personal' },
  extra: { expoClient },
});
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
mkdirSync('updates/runtimes', { recursive: true });
if (existsSync('updates/current.json')) {
  const previous = JSON.parse(readFileSync('updates/current.json', 'utf8'));
  const previousRuntime = JSON.parse(previous.manifest).runtimeVersion;
  if (typeof previousRuntime === 'string' && /^[-a-zA-Z0-9_.]+$/.test(previousRuntime))
    writeFileSync('updates/runtimes/' + previousRuntime + '.json', JSON.stringify(previous));
}
const payload = JSON.stringify({ manifest, signature });
writeFileSync('updates/runtimes/' + runtimeVersion + '.tmp', payload);
renameSync(
  'updates/runtimes/' + runtimeVersion + '.tmp',
  'updates/runtimes/' + runtimeVersion + '.json',
);
writeFileSync('updates/current.tmp', payload);
renameSync('updates/current.tmp', 'updates/current.json');
console.log('Signed OTA prepared:', JSON.parse(manifest).id);
