// Snapshot the SDK's prototype host modules until its next pinned release.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(
  process.argv.find((a) => a.startsWith('--sdk='))?.slice(6) ?? path.join(root, '../gaute-games'),
);
const out = path.join(root, 'src/lib/game-3d');
const files = [
  'glb.mjs',
  'glb.d.mts',
  'scene3d-protocol.ts',
  'scene3d-core.ts',
  'scene3d-batches.ts',
  'scene3d-gestures.ts',
  'scene3d-document.ts',
  'scene3d-runtime.generated.ts',
];
mkdirSync(out, { recursive: true });
for (const file of files) {
  const content = readFileSync(path.join(source, 'sdk', file), 'utf8');
  const target = path.join(out, file);
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== content)
      throw Error(`${file} differs from the SDK. Run node scripts/vendor-game-3d.mjs.`);
  } else writeFileSync(target, content);
}
const hash = createHash('sha256');
files.forEach((file) => hash.update(readFileSync(path.join(out, file))));
console.log('3D SDK snapshot ' + hash.digest('hex').slice(0, 16));
