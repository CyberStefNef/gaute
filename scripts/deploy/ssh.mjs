// Use the runner's OpenSSH, with a pinned host key and temporary private files.
// No downloaded SSH/SCP executables or persistent SSH configuration are needed.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @param {string[]} args
 * @param {string} input
 * @param {Record<string, string | undefined>} env
 * @param {typeof spawnSync} run
 */
export function deploymentSSH(args, input, env = process.env, run = spawnSync) {
  const host = env.DEPLOY_HOST?.trim(),
    user = env.DEPLOY_USER?.trim(),
    key = env.DEPLOY_SSH_KEY?.trim(),
    fingerprint = env.DEPLOY_HOST_FINGERPRINT?.trim();
  if (
    !host ||
    !/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(host) ||
    !user ||
    !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(user)
  )
    throw Error('A valid deployment host and user are required.');
  if (!key || !/^-----BEGIN (?:OPENSSH |RSA |EC |DSA )?PRIVATE KEY-----/.test(key))
    throw Error('A deployment private key is required.');
  if (!fingerprint || !/^SHA256:[A-Za-z0-9+/]{43}=?$/.test(fingerprint))
    throw Error('A pinned SHA256 deployment host fingerprint is required.');
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-deploy-ssh-'));
  chmodSync(directory, 0o700);
  const privateFile = path.join(directory, 'key'),
    knownHosts = path.join(directory, 'known_hosts');
  const execute = (binary, argv, options = {}) => {
    const result = run(binary, argv, {
      encoding: 'utf8',
      timeout: 600_000,
      maxBuffer: 16 * 1024 * 1024,
      ...options,
    });
    if (result.error || result.status !== 0) {
      if (binary === 'ssh' && result.stderr) process.stderr.write(result.stderr);
      throw Error(
        `${binary} deployment operation failed (exit ${result.status ?? 'unavailable'}).`,
      );
    }
    return result.stdout || '';
  };
  try {
    writeFileSync(privateFile, key.replace(/\r\n/g, '\n').trimEnd() + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    let trusted;
    for (let attempt = 0; attempt < 3 && !trusted; attempt++) {
      const scan = run('ssh-keyscan', ['-T', '10', host], {
        encoding: 'utf8',
        timeout: 15000,
        maxBuffer: 64 * 1024,
      });
      for (const line of String(scan.stdout || '')
        .split('\n')
        .filter((x) => x && !x.startsWith('#'))) {
        const info = run('ssh-keygen', ['-E', 'sha256', '-lf', '-'], {
          input: line + '\n',
          encoding: 'utf8',
          timeout: 5000,
        });
        if (info.status === 0 && String(info.stdout).split(/\s+/).includes(fingerprint)) {
          trusted = line;
          break;
        }
      }
      if (scan.status === 0 && !trusted) throw Error('Deployment host fingerprint does not match.');
    }
    if (!trusted) throw Error('Could not verify the deployment host key.');
    writeFileSync(knownHosts, trusted + '\n', { mode: 0o600, flag: 'wx' });
    const options = [
      '-i',
      privateFile,
      '-o',
      'BatchMode=yes',
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'UserKnownHostsFile=' + knownHosts,
      '-o',
      'ConnectTimeout=15',
      '-o',
      'ServerAliveInterval=15',
      '-o',
      'ServerAliveCountMax=3',
    ];
    const [mode, ...rest] = args;
    if (mode === 'exec') {
      if (
        rest.length &&
        (rest.length !== 2 ||
          rest[0] !== '--output' ||
          !/^[A-Za-z_][\w-]*$/.test(rest[1]) ||
          !env.GITHUB_OUTPUT)
      )
        throw Error('Use exec [--output NAME] with a script on stdin.');
      if (!String(input).trim()) throw Error('Supply the remote script on stdin.');
      const stdout = execute('ssh', [...options, '-l', user, host, 'bash -se'], { input });
      if (rest.length) {
        const delimiter = 'gaute_' + randomUUID();
        appendFileSync(env.GITHUB_OUTPUT, `${rest[1]}<<${delimiter}\n${stdout}\n${delimiter}\n`);
      }
      return stdout;
    }
    if (mode === 'upload') {
      if (rest.length !== 4 || rest[0] !== '--source' || rest[2] !== '--target')
        throw Error('Use upload --source PATH --target DIRECTORY.');
      const source = path.resolve(rest[1]),
        target = rest[3];
      if (
        !/^\/(?:opt\/gaute\/maps\/upload-[0-9]+|(?:opt\/gaute\/releases|var\/lib\/gaute\/(?:play-candidate-staging|play-sync))\/github-[A-Za-z0-9-]+)$/.test(
          target,
        )
      )
        throw Error('Invalid deployment staging directory.');
      const isDirectory = statSync(source).isDirectory();
      execute('ssh', [...options, '-l', user, host, 'mkdir -p -- ' + target]);
      const destination = `${user}@${host.includes(':') ? '[' + host + ']' : host}:${target}/`;
      execute('scp', [
        ...options,
        ...(isDirectory ? ['-r'] : []),
        isDirectory ? source + '/.' : source,
        destination,
      ]);
      return 'Release files uploaded.\n';
    }
    throw Error('Choose exec or upload.');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const args = process.argv.slice(2),
      output = deploymentSSH(args, args[0] === 'exec' ? readFileSync(0, 'utf8') : '');
    if (!args.includes('--output')) process.stdout.write(output);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
