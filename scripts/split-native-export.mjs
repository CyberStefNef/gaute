import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';

// Expo exports native assets by hash and web assets with their original paths.
// Move only the files in Expo's Android metadata out of the web/PWA payload.
export async function splitNativeExport(webDirectory, nativeDirectory) {
  const metadata = JSON.parse(await readFile(path.join(webDirectory, 'metadata.json'), 'utf8'));
  const android = metadata.fileMetadata?.android;
  if (!android?.bundle || !Array.isArray(android.assets))
    throw new Error('The shared Expo export must include Android metadata');
  const files = [...new Set([android.bundle, ...android.assets.map((asset) => asset.path)])];
  for (const file of files) {
    if (
      typeof file !== 'string' ||
      path.isAbsolute(file) ||
      file.split(/[\\/]/).some((part) => part === '..' || part === '')
    )
      throw new Error('Invalid native export path');
    await readFile(path.join(webDirectory, file));
  }
  await rm(nativeDirectory, { recursive: true, force: true });
  await mkdir(nativeDirectory, { recursive: true });
  for (const file of [...files, 'metadata.json']) {
    const destination = path.join(nativeDirectory, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await rename(path.join(webDirectory, file), destination);
  }
}
