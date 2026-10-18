import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Compare with the last binary successfully delivered to both Play and our server,
// never merely the previous commit (which might have failed to build or publish).
export function nativeReleaseNeeded(runtime, published, force = false) {
  if (!/^[a-f0-9]{40}$/.test(runtime)) throw Error('Invalid Android fingerprint');
  return force || published?.runtimeVersion !== runtime;
}

// ssh-action captures drone-ssh's status footer as well as command output.
// Accept only our explicit record and fail closed if transport output is missing.
export function publishedNativeFromOutput(output) {
  const prefix = 'GAUTE_NATIVE_RELEASE=';
  const records = output.split('\n').filter((line) => line.startsWith(prefix));
  if (records.length !== 1) throw Error('Missing or ambiguous native publication record');
  return JSON.parse(records[0].slice(prefix.length));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const required = nativeReleaseNeeded(
    process.env.GAUTE_RUNTIME_VERSION,
    publishedNativeFromOutput(process.env.GAUTE_PUBLISHED_NATIVE || ''),
    process.env.GAUTE_FORCE_NATIVE === 'true',
  );
  appendFileSync(process.env.GITHUB_OUTPUT, `required=${required}\n`);
  console.log(required ? 'Native release required' : 'Published native runtime matches; use OTA');
}
