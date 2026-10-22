import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const stateDirectory = '/var/lib/gaute';
const candidatePrefix = 'GAUTE_PLAY_CANDIDATES=';
const identityFields = [
  'versionCode',
  'runtimeVersion',
  'buildFingerprint',
  'sourceCommit',
  'bundleSha256',
];

function candidate(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value.packageName !== 'dev.stef.gaute' ||
    value.track !== 'alpha' ||
    !Number.isSafeInteger(value.versionCode) ||
    value.versionCode < 1 ||
    value.versionCode > 2100000000 ||
    typeof value.runtimeVersion !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value.runtimeVersion) ||
    typeof value.buildFingerprint !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value.buildFingerprint) ||
    typeof value.sourceCommit !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value.sourceCommit) ||
    typeof value.bundleSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.bundleSha256)
  )
    throw Error('Invalid known Play release candidate');
  return {
    packageName: value.packageName,
    track: value.track,
    versionCode: value.versionCode,
    runtimeVersion: value.runtimeVersion,
    buildFingerprint: value.buildFingerprint,
    sourceCommit: value.sourceCommit,
    bundleSha256: value.bundleSha256,
  };
}

function publication(value) {
  const record = candidate(value);
  if (
    value.releaseLifecycleState !== 'RELEASE_LIFECYCLE_STATE_PUBLISHED' ||
    typeof value.verifiedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.verifiedAt))
  )
    throw Error('Unverified Play publication record');
  return {
    ...record,
    verifiedAt: value.verifiedAt,
    releaseLifecycleState: value.releaseLifecycleState,
  };
}

function sameIdentity(left, right) {
  return identityFields.every((field) => left[field] === right[field]);
}

function atomicRecord(destination, record) {
  const temporary = destination + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(record, null, 2) + '\n', {
      mode: 0o644,
      flag: 'wx',
    });
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function collectPlayCandidates(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => candidate(JSON.parse(readFileSync(path.join(directory, entry.name), 'utf8'))));
}

export function parsePlayCandidates(output) {
  const records = output.split(/\r?\n/).filter((line) => line.startsWith(candidatePrefix));
  if (records.length !== 1) throw Error('Missing or ambiguous Play candidate collection');
  const values = JSON.parse(records[0].slice(candidatePrefix.length));
  if (!Array.isArray(values) || !values.length) throw Error('No known Play release candidates');
  return values.map(candidate);
}

/** The caller holds deploy.lock. Registration never advertises a pending release. */
export function registerPlayCandidate(source, directory) {
  const next = candidate(JSON.parse(readFileSync(source, 'utf8')));
  mkdirSync(directory, { recursive: true });
  for (const previous of collectPlayCandidates(directory)) {
    if (previous.versionCode === next.versionCode && !sameIdentity(previous, next))
      throw Error('Conflicting known Play candidate identity');
    if (previous.runtimeVersion === next.runtimeVersion && previous.versionCode > next.versionCode)
      throw Error('Refusing to rewind a known Play candidate');
  }
  atomicRecord(path.join(directory, next.runtimeVersion + '.json'), next);
  return next;
}

/** The caller holds deploy.lock. Validate completely before replacing current availability. */
export function activatePlayRelease(source, destination) {
  const next = publication(JSON.parse(readFileSync(source, 'utf8')));
  if (existsSync(destination)) {
    const previous = publication(JSON.parse(readFileSync(destination, 'utf8')));
    if (previous.versionCode > next.versionCode)
      throw Error('Refusing to rewind Play release metadata');
    if (previous.versionCode === next.versionCode) {
      if (!sameIdentity(previous, next)) throw Error('Conflicting published Play release identity');
      if (Date.parse(previous.verifiedAt) > Date.parse(next.verifiedAt))
        throw Error('Refusing an older Play availability verification');
    }
  }
  atomicRecord(destination, next);
  return next;
}

function main() {
  const [command, source, destination, ...extra] = process.argv.slice(2);
  if (extra.length) throw Error('Unexpected Play release state arguments');
  if (command === 'collect' && !destination) {
    process.stdout.write(
      candidatePrefix +
        JSON.stringify(
          collectPlayCandidates(source || path.join(stateDirectory, 'play-candidates')),
        ) +
        '\n',
    );
  } else if (command === 'parse' && source && !destination) {
    const records = parsePlayCandidates(process.env.GAUTE_PLAY_CANDIDATES_OUTPUT || '');
    writeFileSync(source, JSON.stringify(records) + '\n', { mode: 0o600 });
    console.log(`Collected ${records.length} known Play candidates`);
  } else if (command === 'register' && source) {
    const record = registerPlayCandidate(
      source,
      destination || path.join(stateDirectory, 'play-candidates'),
    );
    console.log(`Registered Play candidate ${record.versionCode}; availability unchanged`);
  } else if (command === 'activate' && source) {
    const record = activatePlayRelease(
      source,
      destination || path.join(stateDirectory, 'play-release.json'),
    );
    console.log(
      `Verified Play alpha availability: ${record.versionCode} (${record.runtimeVersion})`,
    );
  } else
    throw Error(
      'Use collect [directory], parse output.json, register candidate.json or activate play-release.json',
    );
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
