import assert from 'node:assert/strict';
import { test } from 'node:test';
import { access, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { planCleanup, pruneReleases } from '../scripts/deploy/prune-releases.mjs';

async function fixture(t: { after: (cleanup: () => Promise<void>) => void }) {
  const root = await mkdtemp(path.join(tmpdir(), 'gaute-retention-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const releaseRoot = path.join(root, 'app');
  const stateRoot = path.join(root, 'state');
  const now = Date.now();
  await mkdir(path.join(releaseRoot, 'releases'), { recursive: true });
  await mkdir(path.join(stateRoot, 'backups'), { recursive: true });
  function name(run: number, attempt = 1) {
    return `github-${run}-${attempt}-${'a'.repeat(40)}`;
  }
  async function release(
    folder: string,
    run: number,
    activated = true,
    ageHours = 48,
    attempt = 1,
  ) {
    const location = path.join(releaseRoot, folder, name(run, attempt));
    await mkdir(location);
    await writeFile(path.join(location, 'payload'), 'release bytes');
    if (activated) await writeFile(path.join(location, '.activated'), '');
    await utimes(location, now / 1000 - ageHours * 3600, now / 1000 - ageHours * 3600);
    return location;
  }
  async function point(pointer: string, target: string) {
    await symlink(target, path.join(releaseRoot, pointer));
  }
  return { root, releaseRoot, stateRoot, now, name, release, point };
}

test('retention protects active and rollback targets even after selecting an older release', async (t) => {
  const f = await fixture(t);
  const web = [];
  for (let run = 1; run <= 7; run++) web.push(await f.release('releases', run));
  await f.point('current', web[0]);
  await f.point('web-previous', web[1]);
  assert.deepEqual(await planCleanup(f), [web[3], web[2]]);
});

test('retention sorts web run attempts and preserves the rollback pointer', async (t) => {
  const f = await fixture(t);
  await f.point('current', await f.release('releases', 1));
  const previous = await f.release('releases', 2);
  await f.point('web-previous', previous);
  const obsolete = await f.release('releases', 3);
  await f.release('releases', 4);
  await f.release('releases', 4, true, 48, 2);
  await f.release('releases', 4, true, 48, 3);
  assert.deepEqual(await planCleanup(f), [obsolete]);
});

test('web cleanup works without native storage and ignores retired native pointers', async (t) => {
  const f = await fixture(t);
  await f.point('current', await f.release('releases', 1));
  assert.deepEqual(await planCleanup(f), []);
  await mkdir(path.join(f.releaseRoot, 'native-releases'));
  const retired = await f.release('native-releases', 1);
  await f.point('native-current', path.join(f.root, 'missing'));
  await f.point('native-previous', f.root);
  assert.deepEqual(await pruneReleases(f, true), []);
  assert.equal(await readFile(path.join(retired, 'payload'), 'utf8'), 'release bytes');
});

test('incomplete uploads have a 24-hour grace period and never displace successful rollbacks', async (t) => {
  const f = await fixture(t);
  const current = await f.release('releases', 3);
  await f.point('current', current);
  await f.release('releases', 1);
  await f.release('releases', 2);
  await f.release('releases', 4, false, 1);
  const abandoned = await f.release('releases', 5, false, 25);
  assert.deepEqual(await planCleanup(f), [abandoned]);
});

test('dry run does not delete; apply removes obsolete releases and only their old rollback copies', async (t) => {
  const f = await fixture(t);
  const obsolete = await f.release('releases', 1);
  await f.release('releases', 2);
  await f.release('releases', 3);
  await f.point('current', await f.release('releases', 4));
  const oldBackup = path.join(f.stateRoot, 'backups', f.name(1));
  const retainedBackup = path.join(f.stateRoot, 'backups', f.name(4));
  const recentBackup = path.join(f.stateRoot, 'backups', f.name(5));
  for (const location of [oldBackup, retainedBackup, recentBackup]) await mkdir(location);
  await utimes(oldBackup, 0, 0);
  const survivors = [
    path.join(f.stateRoot, 'backups', 'convex', 'snapshot.zip'),
    path.join(f.stateRoot, 'updates', 'assets', 'old-runtime.js'),
    path.join(f.stateRoot, 'updates', 'runtimes', 'old-runtime.json'),
    path.join(f.stateRoot, 'convex', 'database.sqlite'),
    path.join(f.stateRoot, 'catalogues', 'published.json'),
    path.join(f.releaseRoot, 'releases', 'manual-release', 'payload'),
    path.join(f.root, 'unrelated', 'payload'),
  ];
  for (const location of survivors) {
    await mkdir(path.dirname(location), { recursive: true });
    await writeFile(location, 'must survive');
  }
  await symlink(path.join(f.root, 'unrelated'), path.join(f.releaseRoot, 'releases', f.name(0)));
  await symlink(path.join(f.root, 'unrelated'), path.join(obsolete, 'external'));
  const planned = await pruneReleases(f);
  assert.deepEqual(planned, [obsolete, oldBackup]);
  await access(obsolete);
  await pruneReleases(f, true);
  await assert.rejects(access(obsolete), { code: 'ENOENT' });
  await assert.rejects(access(oldBackup), { code: 'ENOENT' });
  await access(retainedBackup);
  await access(recentBackup);
  for (const location of survivors) assert.equal(await readFile(location, 'utf8'), 'must survive');
});

test('invalid live or rollback pointers abort all deletion before applying a partial plan', async (t) => {
  const f = await fixture(t);
  const obsolete = await f.release('releases', 1);
  await f.release('releases', 2);
  await f.release('releases', 3);
  await f.point('current', await f.release('releases', 4));
  await f.point('web-previous', path.join(f.root, 'missing'));
  await assert.rejects(pruneReleases(f, true));
  await access(obsolete);
  await rm(path.join(f.releaseRoot, 'web-previous'));
  await f.point('web-previous', f.root);
  await assert.rejects(pruneReleases(f, true), /escapes/);
  await access(obsolete);
});

test('symlinked release roots are refused', async (t) => {
  const f = await fixture(t);
  await f.point('current', await f.release('releases', 1));
  const alias = path.join(f.root, 'alias');
  await symlink(f.releaseRoot, alias);
  await assert.rejects(planCleanup({ ...f, releaseRoot: alias }), /real directory/);
});
