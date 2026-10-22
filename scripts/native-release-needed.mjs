import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Compare with the last successfully activated server binary. When Play uploads
// are enabled, submission precedes activation. A Git commit alone proves neither.
export function nativeReleaseNeeded(runtime, published) {
  if (typeof runtime !== 'string' || !/^[a-f0-9]{40}$/.test(runtime))
    throw Error('Invalid Android fingerprint');
  if (
    !published ||
    typeof published !== 'object' ||
    Array.isArray(published) ||
    typeof published.runtimeVersion !== 'string' ||
    !/^[a-f0-9]{40}$/.test(published.runtimeVersion)
  )
    throw Error('Missing or invalid published native runtime');
  return published.runtimeVersion !== runtime;
}

export function nativePublicationAllowed(runtime, published, eventName, publishNative) {
  return (
    nativeReleaseNeeded(runtime, published) &&
    eventName === 'workflow_dispatch' &&
    publishNative === 'true'
  );
}

// ssh-action captures drone-ssh's status footer as well as command output.
// Accept only our explicit record and fail closed if transport output is missing.
export function publishedNativeFromOutput(output) {
  const prefix = 'GAUTE_NATIVE_RELEASE=';
  const records = output.split('\n').filter((line) => line.startsWith(prefix));
  if (records.length !== 1) throw Error('Missing or ambiguous native publication record');
  return JSON.parse(records[0].slice(prefix.length));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const published = publishedNativeFromOutput(process.env.GAUTE_PUBLISHED_NATIVE || '');
  const required = nativeReleaseNeeded(process.env.GAUTE_RUNTIME_VERSION, published);
  const publish = nativePublicationAllowed(
    process.env.GAUTE_RUNTIME_VERSION,
    published,
    process.env.GITHUB_EVENT_NAME,
    process.env.GAUTE_PUBLISH_NATIVE,
  );
  appendFileSync(process.env.GITHUB_OUTPUT, `required=${required}\npublish=${publish}\n`);
  const message = !required
    ? 'Published native runtime matches; use OTA. No native publication.'
    : publish
      ? 'Native runtime changed; explicit manual publication authorized.'
      : 'Native runtime changed; review required. Automatic native publication disabled.';
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n');
}
