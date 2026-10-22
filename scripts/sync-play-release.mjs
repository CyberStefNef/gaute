import { readFileSync, writeFileSync, renameSync, existsSync, realpathSync } from 'node:fs';
import { randomUUID, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const packageName = 'dev.stef.gaute';
const track = 'alpha';

function validateCandidate(candidate) {
  if (
    candidate?.packageName !== packageName ||
    candidate.track !== track ||
    !Number.isSafeInteger(candidate.versionCode) ||
    candidate.versionCode < 1 ||
    candidate.versionCode > 2100000000 ||
    typeof candidate.runtimeVersion !== 'string' ||
    !/^[a-f0-9]{40}$/.test(candidate.runtimeVersion) ||
    typeof candidate.buildFingerprint !== 'string' ||
    !/^[a-f0-9]{40}$/.test(candidate.buildFingerprint) ||
    typeof candidate.sourceCommit !== 'string' ||
    !/^[a-f0-9]{40}$/.test(candidate.sourceCommit) ||
    typeof candidate.bundleSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(candidate.bundleSha256)
  )
    throw Error('Invalid known Play release candidate');
}

// edits.tracks completed alone does not prove Google has published a review.
// The release lifecycle API distinguishes PUBLISHED from IN_REVIEW and approved.
export function verifiedPlayRelease(candidate, proof, verifiedAt = new Date().toISOString()) {
  validateCandidate(candidate);
  const versions = (proof.releases.releases ?? [])
    .filter(
      (release) =>
        release.track === track &&
        release.releaseLifecycleState === 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
    )
    .flatMap((release) => release.activeArtifacts ?? [])
    .map((artifact) => artifact.versionCode);
  if (!versions.includes(candidate.versionCode) || Math.max(...versions) !== candidate.versionCode)
    throw Error('Candidate is not the newest published Play alpha release');
  if (
    proof.track.track !== track ||
    !proof.track.releases?.some(
      (release) =>
        release.status === 'completed' &&
        release.versionCodes?.includes(String(candidate.versionCode)),
    )
  )
    throw Error('Candidate alpha rollout is not completed');
  const bundle = proof.bundles.bundles?.find((item) => item.versionCode === candidate.versionCode);
  if (bundle?.sha256?.toLowerCase() !== candidate.bundleSha256)
    throw Error('Published Play bundle SHA-256 does not match the known candidate');
  if (!Number.isFinite(Date.parse(verifiedAt))) throw Error('Invalid verification time');
  return {
    packageName,
    track,
    versionCode: candidate.versionCode,
    runtimeVersion: candidate.runtimeVersion,
    buildFingerprint: candidate.buildFingerprint,
    sourceCommit: candidate.sourceCommit,
    bundleSha256: candidate.bundleSha256,
    verifiedAt,
    releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
  };
}

/** Reads availability and bundle identity; the temporary edit is never committed. */
export async function inspectPlayRelease(candidate, request) {
  validateCandidate(candidate);
  const edit = await request('edits', 'POST');
  if (typeof edit.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(edit.id))
    throw Error('Invalid temporary Play query ID');
  let currentTrack, bundles;
  try {
    [currentTrack, bundles] = await Promise.all([
      request('edits/' + edit.id + '/tracks/' + track),
      request('edits/' + edit.id + '/bundles'),
    ]);
  } finally {
    await request('edits/' + edit.id, 'DELETE');
  }
  // Read actual availability after deleting the snapshot query.
  const releases = await request('tracks/' + track + '/releases');
  return verifiedPlayRelease(candidate, { track: currentTrack, bundles, releases });
}

export async function inspectPlayReleaseCandidates(candidates, request) {
  if (!Array.isArray(candidates) || !candidates.length)
    throw Error('Known Play candidates must be a nonempty array');
  const known = new Map();
  for (const candidate of candidates) {
    validateCandidate(candidate);
    const previous = known.get(candidate.versionCode);
    if (
      previous &&
      ['runtimeVersion', 'buildFingerprint', 'sourceCommit', 'bundleSha256'].some(
        (field) => previous[field] !== candidate[field],
      )
    )
      throw Error('Ambiguous known Play candidate version');
    known.set(candidate.versionCode, candidate);
  }
  const releases = await request('tracks/' + track + '/releases');
  const published = (releases.releases ?? [])
    .filter(
      (release) =>
        release.track === track &&
        release.releaseLifecycleState === 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
    )
    .flatMap((release) => release.activeArtifacts ?? [])
    .map((artifact) => artifact.versionCode);
  const candidate = known.get(Math.max(...published));
  if (!candidate) throw Error('Newest published Play alpha version has no known native candidate');
  return inspectPlayRelease(candidate, request);
}

export function writePlayRelease(destination, release) {
  validateCandidate(release);
  if (
    release.releaseLifecycleState !== 'RELEASE_LIFECYCLE_STATE_PUBLISHED' ||
    !Number.isFinite(Date.parse(release.verifiedAt))
  )
    throw Error('Unverified Play publication record');
  if (existsSync(destination)) {
    const previous = JSON.parse(readFileSync(destination, 'utf8'));
    if (previous.versionCode > release.versionCode)
      throw Error('Refusing to rewind Play release metadata');
  }
  const temporary = destination + '.' + randomUUID() + '.tmp';
  writeFileSync(temporary, JSON.stringify(release, null, 2) + '\n', { mode: 0o644 });
  renameSync(temporary, destination);
}

async function publisherRequest() {
  let credential;
  try {
    credential = process.env.PLAY_SERVICE_ACCOUNT_JSON
      ? JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON)
      : JSON.parse(readFileSync(process.env.GAUTE_PLAY_SERVICE_ACCOUNT_FILE, 'utf8'));
  } catch {
    throw Error('Cannot read the Play publisher credential');
  }
  if (typeof credential?.client_email !== 'string' || typeof credential.private_key !== 'string')
    throw Error('Invalid Play publisher credential');
  const now = Math.floor(Date.now() / 1000),
    encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    encode({
      iss: credential.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    });
  const auth = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion:
        input +
        '.' +
        sign('RSA-SHA256', Buffer.from(input), credential.private_key).toString('base64url'),
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!auth.ok) throw Error('Play authentication failed: HTTP ' + auth.status);
  const token = (await auth.json()).access_token;
  return async (endpoint, method = 'GET') => {
    const response = await fetch(
      'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/' +
        packageName +
        '/' +
        endpoint,
      {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: '{}' } : {}),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok)
      throw Error(
        'Play query ' + method + ' ' + endpoint.split('/')[0] + ' failed: HTTP ' + response.status,
      );
    return response.status === 204 ? null : response.json();
  };
}

async function main() {
  const single = process.argv.includes('--candidate');
  const multiple = process.argv.includes('--candidates');
  const candidateFile =
    process.argv[process.argv.indexOf(single ? '--candidate' : '--candidates') + 1];
  const output = process.argv[process.argv.indexOf('--output') + 1];
  if (single === multiple || !candidateFile || !process.argv.includes('--output') || !output)
    throw Error(
      'Use --candidate known-build.json or --candidates known-builds.json, --output play-release.json and a publisher credential environment variable',
    );
  const candidate = JSON.parse(readFileSync(candidateFile, 'utf8'));
  const request = await publisherRequest();
  const release = multiple
    ? await inspectPlayReleaseCandidates(candidate, request)
    : await inspectPlayRelease(candidate, request);
  writePlayRelease(output, release);
  console.log(
    `Verified published Play alpha ${release.versionCode} (${release.runtimeVersion}); metadata written to ${output}`,
  );
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
