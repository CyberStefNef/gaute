import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';

// Expo exports native assets by hash and web assets with their original paths.
// Move only files listed in Expo's native metadata out of the web/PWA payload.
export async function splitNativeExport(webDirectory, nativeDirectory) {
  const metadata = JSON.parse(await readFile(path.join(webDirectory, 'metadata.json'), 'utf8'));
  const platforms = ['android', 'ios'].filter((platform) => metadata.fileMetadata?.[platform]);
  if (!platforms.length) throw new Error('The shared Expo export must include native metadata');
  const files = [
    ...new Set(
      platforms.flatMap((platform) => {
        const entry = metadata.fileMetadata[platform];
        if (!entry.bundle || !Array.isArray(entry.assets))
          throw new Error(`Invalid ${platform} export metadata`);
        return [entry.bundle, ...entry.assets.map((asset) => asset.path)];
      }),
    ),
  ];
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
