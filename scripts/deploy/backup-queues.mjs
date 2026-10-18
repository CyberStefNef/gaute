import { backup, DatabaseSync } from 'node:sqlite';
import { chmod, mkdir, mkdtemp, open, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ownBackup = /^gaute-queues-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{16}\.sqlite$/;
const retention = 14;

export async function backupQueues({
  source = process.env.GAUTE_BACKUP_SOURCE || '/var/lib/gaute/data/queues.sqlite',
  directory = process.env.GAUTE_BACKUP_DIR || '/var/lib/gaute/backups',
} = {}) {
  if (!path.isAbsolute(source) || !path.isAbsolute(directory))
    throw Error('Backup paths must be absolute');
  if (!(await stat(source)).isFile()) throw Error('Queue database is not a file');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const temporary = await mkdtemp(path.join(directory, '.gaute-backup-'));
  const temporaryFile = path.join(temporary, 'snapshot.sqlite');
  let database;
  try {
    const placeholder = await open(temporaryFile, 'wx', 0o600);
    await placeholder.close();
    database = new DatabaseSync(source, { readOnly: true, timeout: 5000 });
    await backup(database, temporaryFile);
    database.close();
    database = undefined;
    const snapshot = new DatabaseSync(temporaryFile, { timeout: 5000 });
    // Publish a self-contained file even when the live database uses WAL.
    try {
      snapshot.exec('PRAGMA journal_mode=DELETE;');
      const result = snapshot.prepare('PRAGMA integrity_check').all();
      if (result.length !== 1 || result[0].integrity_check !== 'ok')
        throw Error('Backup integrity check failed');
    } finally {
      snapshot.close();
    }
    await chmod(temporaryFile, 0o600);
    const file = await open(temporaryFile, 'r');
    try {
      await file.sync();
    } finally {
      await file.close();
    }
    const filename =
      'gaute-queues-' +
      new Date().toISOString().replace(/[:.]/g, '-') +
      '-' +
      randomBytes(8).toString('hex') +
      '.sqlite';
    const destination = path.join(directory, filename);
    await rename(temporaryFile, destination);
    // Match only this script's private snapshot names, never migration archives.
    const candidates = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && ownBackup.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .reverse();
    const kept = new Set(
      [filename, ...candidates.filter((name) => name !== filename)].slice(0, retention),
    );
    const removed = candidates.filter((name) => !kept.has(name));
    for (const name of removed) await unlink(path.join(directory, name));
    const folder = await open(directory, 'r');
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
    return {
      file: destination,
      bytes: (await stat(destination)).size,
      retained: Math.min(candidates.length, retention),
      removed: removed.length,
    };
  } finally {
    database?.close();
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await backupQueues()));
  } catch (error) {
    console.error('Queue backup failed:', error instanceof Error ? error.message : 'Unknown error');
    process.exitCode = 1;
  }
}
