import { build } from 'esbuild';
import { cp, mkdir, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const out = path.resolve('artifacts/gaute-release');
if (!process.argv.includes('--skip-web')) await import('./build-web.mjs');
await readFile('web-build/index.html');
await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, 'server/hosted'), { recursive: true });
await build({
  entryPoints: ['server/hosted/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: path.join(out, 'server/hosted/index.mjs'),
});
await build({
  entryPoints: ['scripts/publish-catalogue.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: path.join(out, 'scripts/publish-catalogue.mjs'),
});
await cp(
  'scripts/catalogue-publisher-service.mjs',
  path.join(out, 'scripts/catalogue-publisher-service.mjs'),
);
await cp('scripts/deploy', path.join(out, 'scripts/deploy'), { recursive: true });
for (const name of ['catalogue-contribution-worker', 'catalogue-contributors']) {
  await build({
    entryPoints: [`scripts/${name}.ts`],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    outfile: path.join(out, `scripts/${name}.mjs`),
  });
}
await cp('web-build', path.join(out, 'web'), { recursive: true });

// Local web/server builds need no release credentials. Deployment supplies the
// update generated for this native runtime. APKs have an independent lifecycle.
if (process.env.GAUTE_INCLUDE_UPDATES === '1') {
  await cp('updates', path.join(out, 'updates'), { recursive: true });
}
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
await writeFile(
  path.join(out, 'release.json'),
  JSON.stringify(
    {
      sourceCommit,
      runNumber: Number(process.env.GITHUB_RUN_NUMBER || 0),
      runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT || 0),
      runtimeVersion: process.env.GAUTE_RUNTIME_VERSION || null,
      iosRuntimeVersion: process.env.GAUTE_IOS_RUNTIME_VERSION || null,
    },
    null,
    2,
  ) + '\n',
);
async function checksums(directory = '') {
  const lines = [];
  for (const entry of await readdir(path.join(out, directory), { withFileTypes: true })) {
    const name = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) lines.push(...(await checksums(name)));
    else
      lines.push(
        createHash('sha256')
          .update(await readFile(path.join(out, name)))
          .digest('hex') +
          '  ' +
          name,
      );
  }
  return lines;
}
await writeFile(path.join(out, 'SHA256SUMS'), (await checksums()).join('\n') + '\n');
console.log('Gaute server and website built in artifacts/gaute-release');
