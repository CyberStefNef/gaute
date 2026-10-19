import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const releaseName = /^github-(\d+)-(\d+)-[a-f0-9]{40}$/;
const gracePeriod = 24 * 60 * 60 * 1000;

async function directory(location) {
  if (!(await lstat(location)).isDirectory() || (await realpath(location)) !== location)
    throw new Error(`Refusing cleanup outside a real directory: ${location}`);
}

async function pointer(location, parent, optional = false) {
  const link = await lstat(location).catch((error) => {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  });
  if (!link) return null;
  if (!link.isSymbolicLink()) throw new Error(`Expected release symlink: ${location}`);
  const target = await realpath(location);
  if (path.dirname(target) !== parent || !releaseName.test(path.basename(target)))
    throw new Error(`Release pointer escapes ${parent}: ${location}`);
  await directory(target);
  return target;
}

async function releases(parent) {
  await directory(parent);
  const result = [];
  for (const entry of await readdir(parent, { withFileTypes: true })) {
    const match = releaseName.exec(entry.name);
    if (!entry.isDirectory() || !match) continue;
    const location = path.join(parent, entry.name);
    const activated = await lstat(path.join(location, '.activated')).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    result.push({
      location,
      activated: activated?.isFile() ?? false,
      modified: (await lstat(location)).mtimeMs,
      run: Number(match[1]),
      attempt: Number(match[2]),
    });
  }
  return result.sort((a, b) => b.run - a.run || b.attempt - a.attempt);
}

// The caller holds deploy.lock. Validate both live pointers before planning any deletion.
export async function planCleanup({
  releaseRoot = '/opt/gaute',
  stateRoot = '/var/lib/gaute',
  now = Date.now(),
} = {}) {
  await directory(releaseRoot);
  await directory(stateRoot);
  const remove = [];
  const retainedWeb = new Set();
  for (const [folder, current, previous] of [
    ['releases', 'current', 'web-previous'],
    ['native-releases', 'native-current', 'native-previous'],
  ]) {
    const parent = path.join(releaseRoot, folder);
    const protectedPaths = new Set([
      await pointer(path.join(releaseRoot, current), parent),
      await pointer(path.join(releaseRoot, previous), parent, true),
    ]);
    const candidates = await releases(parent);
    const keep = new Set(candidates.filter((entry) => entry.activated).slice(0, 3));
    for (const entry of candidates) {
      if (
        protectedPaths.has(entry.location) ||
        keep.has(entry) ||
        (!entry.activated && now - entry.modified < gracePeriod)
      ) {
        if (folder === 'releases') retainedWeb.add(path.basename(entry.location));
      } else remove.push(entry.location);
    }
  }
  // Deployment rollback copies follow their web release. Convex exports and all
  // shared OTA manifests/assets are outside this policy and are never traversed.
  for (const entry of await releases(path.join(stateRoot, 'backups'))) {
    if (!retainedWeb.has(path.basename(entry.location)) && now - entry.modified >= gracePeriod)
      remove.push(entry.location);
  }
  return remove;
}

export async function pruneReleases(options = {}, apply = false) {
  const removals = await planCleanup(options);
  for (const location of removals) {
    await directory(location);
    console.log(`${apply ? 'Removing' : 'Would remove'} ${location}`);
    if (apply) await rm(location, { recursive: true });
  }
  console.log(`${apply ? 'Removed' : 'Planned'} ${removals.length} obsolete release directories.`);
  return removals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.slice(2).some((argument) => !['--apply', '--dry-run'].includes(argument)))
    throw new Error('Usage: prune-releases.mjs [--dry-run | --apply]');
  pruneReleases({}, process.argv.includes('--apply')).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
