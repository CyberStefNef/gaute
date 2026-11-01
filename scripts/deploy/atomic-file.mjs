import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Readers see the old or new file, never a partial one. `durable` also survives power loss. */
export function writeFileAtomic(file, content, { mode = 0o644, durable = false } = {}) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    const descriptor = openSync(temporary, 'wx', mode);
    try {
      writeFileSync(descriptor, content);
      if (durable) fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, file);
    if (durable) {
      const directory = openSync(path.dirname(path.resolve(file)), 'r');
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    }
  } finally {
    rmSync(temporary, { force: true });
  }
}
