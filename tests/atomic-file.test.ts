import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from '../scripts/deploy/atomic-file.mjs';

test('atomic writes replace the file, apply its mode and leave no temporary file', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-atomic-'));
  try {
    const file = path.join(directory, 'state.json');
    writeFileAtomic(file, 'old');
    writeFileAtomic(file, 'new', { mode: 0o600, durable: true });
    assert.equal(readFileSync(file, 'utf8'), 'new');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(directory), ['state.json']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a failed write leaves the previous file and no temporary file', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-atomic-'));
  try {
    assert.throws(() => writeFileAtomic(path.join(directory, 'missing', 'state.json'), 'value'));
    assert.deepEqual(readdirSync(directory), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
