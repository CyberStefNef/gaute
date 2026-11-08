import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deploymentSSH } from '../scripts/deploy/ssh.mjs';

function fixture(t: any) {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-ssh-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    DEPLOY_HOST: 'example.invalid',
    DEPLOY_USER: 'deployer',
    DEPLOY_SSH_KEY:
      '-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic-private-key\n-----END OPENSSH PRIVATE KEY-----',
    DEPLOY_HOST_FINGERPRINT: 'SHA256:' + 'a'.repeat(43),
    GITHUB_OUTPUT: path.join(root, 'outputs'),
  };
  const calls: any[] = [],
    keyFiles: string[] = [];
  let match = true,
    fail = false;
  const run = (binary: string, args: string[], options: any) => {
    calls.push({ binary, args, options });
    if (binary === 'ssh-keyscan')
      return { status: 0, stdout: 'example.invalid ssh-ed25519 SYNTHETIC_PUBLIC_KEY\n' };
    if (binary === 'ssh-keygen')
      return {
        status: 0,
        stdout: '256 SHA256:' + (match ? 'a' : 'b').repeat(43) + ' example.invalid (ED25519)\n',
      };
    const key = args[args.indexOf('-i') + 1];
    keyFiles.push(key);
    assert.equal(statSync(key).mode & 0o777, 0o600);
    assert.equal(statSync(path.dirname(key)).mode & 0o777, 0o700);
    assert.equal(readFileSync(key, 'utf8'), env.DEPLOY_SSH_KEY + '\n');
    assert.ok(args.includes('StrictHostKeyChecking=yes'));
    return { status: fail ? 255 : 0, stdout: 'REMOTE_METADATA=ok\n', stderr: '' };
  };
  return {
    root,
    env,
    calls,
    keyFiles,
    run,
    setMatch: (value: boolean) => {
      match = value;
    },
    setFail: () => {
      fail = true;
    },
  };
}
test('deployment SSH verifies the pinned host before authenticating and removes temporary credentials', (t) => {
  const f = fixture(t);
  assert.equal(deploymentSSH(['exec'], 'printf test', f.env, f.run as any), 'REMOTE_METADATA=ok\n');
  const ssh = f.calls.find((x) => x.binary === 'ssh');
  assert.equal(ssh.options.input, 'printf test');
  assert.equal(ssh.args.at(-1), 'bash -se');
  assert.ok(f.keyFiles.every((file) => !existsSync(file)));
});
test('a wrong host key never reaches an authenticated deployment command', (t) => {
  const f = fixture(t);
  f.setMatch(false);
  assert.throws(
    () => deploymentSSH(['exec'], 'dangerous remote command', f.env, f.run as any),
    /fingerprint does not match/,
  );
  assert.ok(f.calls.every((x) => !['ssh', 'scp'].includes(x.binary)));
});
test('deployment command failures clean private files and never expose the key in the error', (t) => {
  const f = fixture(t);
  f.setFail();
  assert.throws(
    () => deploymentSSH(['exec'], 'printf test', f.env, f.run as any),
    (error: any) =>
      /exit 255/.test(error.message) && !error.message.includes('synthetic-private-key'),
  );
  assert.ok(f.keyFiles.every((file) => !existsSync(file)));
});
test('deployment output capture preserves multiline metadata and upload stages only directory contents', (t) => {
  const f = fixture(t);
  deploymentSSH(['exec', '--output', 'stdout'], 'printf metadata', f.env, f.run as any);
  const output = readFileSync(f.env.GITHUB_OUTPUT, 'utf8');
  assert.match(output, /stdout<<gaute_/);
  assert.match(output, /REMOTE_METADATA=ok/);
  assert.ok(!output.includes(f.env.DEPLOY_SSH_KEY));
  writeFileSync(path.join(f.root, 'fixture'), 'synthetic artifact');
  deploymentSSH(
    ['upload', '--source', f.root, '--target', '/opt/gaute/releases/github-1-1-test'],
    '',
    f.env,
    f.run as any,
  );
  const scp = f.calls.find((x) => x.binary === 'scp');
  assert.ok(scp.args.includes(f.root + '/.'));
  assert.equal(scp.args.at(-1), 'deployer@example.invalid:/opt/gaute/releases/github-1-1-test/');
  deploymentSSH(
    ['upload', '--source', f.root, '--target', '/opt/gaute/maps/upload-123'],
    '',
    f.env,
    f.run as any,
  );
  const mapUpload = f.calls.filter((x) => x.binary === 'scp').at(-1);
  assert.equal(mapUpload.args.at(-1), 'deployer@example.invalid:/opt/gaute/maps/upload-123/');
  assert.throws(
    () =>
      deploymentSSH(
        ['upload', '--source', f.root, '--target', '/etc/gaute'],
        '',
        f.env,
        f.run as any,
      ),
    /staging directory/,
  );
});
