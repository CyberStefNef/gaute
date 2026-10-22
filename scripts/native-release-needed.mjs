import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Compare native build inputs with the verified current Play testing baseline.
// The installed runtime and build fingerprint are separate, explicit identities.
export function nativeReleaseNeeded(runtime, published) {
  if (typeof runtime !== 'string' || !/^[a-f0-9]{40}$/.test(runtime))
    throw Error('Invalid Android fingerprint');
  if (
    !published ||
    typeof published !== 'object' ||
    Array.isArray(published) ||
    published.packageName !== 'dev.stef.gaute' ||
    published.track !== 'alpha' ||
    !Number.isSafeInteger(published.versionCode) ||
    published.versionCode < 1 ||
    typeof published.runtimeVersion !== 'string' ||
    !/^[a-f0-9]{40}$/.test(published.runtimeVersion) ||
    typeof published.buildFingerprint !== 'string' ||
    !/^[a-f0-9]{40}$/.test(published.buildFingerprint)
  )
    throw Error('Missing or invalid published Play release');
  return published.buildFingerprint !== runtime;
}

export function nativePublicationAllowed(runtime, published, eventName, publishNative, candidate) {
  const required = nativeReleaseNeeded(runtime, published);
  if (candidate != null) nativeReleaseNeeded(runtime, candidate);
  return (
    required &&
    eventName === 'workflow_dispatch' &&
    publishNative === 'true' &&
    !(candidate?.buildFingerprint === runtime && candidate.versionCode > published.versionCode)
  );
}

// ssh-action captures drone-ssh's status footer as well as command output.
// Accept only our explicit record and fail closed if transport output is missing.
export function publishedNativeFromOutput(output) {
  const prefix = 'GAUTE_PLAY_RELEASE=';
  const records = output.split('\n').filter((line) => line.startsWith(prefix));
  if (records.length !== 1) throw Error('Missing or ambiguous Play publication record');
  return JSON.parse(records[0].slice(prefix.length));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.env.GAUTE_PUBLISHED_PLAY || '';
  const published = publishedNativeFromOutput(output);
  const candidatePrefix = 'GAUTE_PLAY_CANDIDATE=';
  const candidates = output.split('\n').filter((line) => line.startsWith(candidatePrefix));
  if (candidates.length > 1) throw Error('Ambiguous pending Play candidate');
  const candidate = candidates.length
    ? JSON.parse(candidates[0].slice(candidatePrefix.length))
    : null;
  const required = nativeReleaseNeeded(process.env.GAUTE_RUNTIME_VERSION, published);
  const publish = nativePublicationAllowed(
    process.env.GAUTE_RUNTIME_VERSION,
    published,
    process.env.GITHUB_EVENT_NAME,
    process.env.GAUTE_PUBLISH_NATIVE,
    candidate,
  );
  appendFileSync(process.env.GITHUB_OUTPUT, `required=${required}\npublish=${publish}\n`);
  const message = !required
    ? 'Play testing supports this native runtime; use OTA. No native publication.'
    : candidate?.buildFingerprint === process.env.GAUTE_RUNTIME_VERSION &&
        candidate.versionCode > published.versionCode
      ? 'This native runtime is already uploaded to Play; awaiting publication. No binary rebuild.'
      : publish
        ? 'Native runtime changed; explicit manual publication authorized.'
        : 'Native runtime changed; review required. Automatic native publication disabled.';
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n');
}
