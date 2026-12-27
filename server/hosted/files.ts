import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileHeaders } from './responses';

export function containedFile(root: string, pathname: string): string | undefined {
  try {
    const name = decodeURIComponent(pathname),
      association =
        pathname === '/.well-known/assetlinks.json' ||
        pathname === '/.well-known/apple-app-site-association';
    if (
      name.includes('\0') ||
      name.includes('\\') ||
      name.split('/').some((part) => part === '..' || (!association && part.startsWith('.')))
    )
      return;
    const base = realpathSync(root),
      file = realpathSync(path.resolve(base, '.' + (name.startsWith('/') ? name : '/' + name)));
    if (!file.startsWith(base + path.sep) || !statSync(file).isFile()) return;
    return file;
  } catch {
    return;
  }
}
function streamFile(file: string, start?: number, end?: number) {
  return Readable.toWeb(
    createReadStream(file, {
      ...(start === undefined ? {} : { start }),
      ...(end === undefined ? {} : { end }),
    }),
  ) as ReadableStream<Uint8Array>;
}
export function staticFile(request: Request, file: string, immutable = false) {
  return new Response(request.method === 'HEAD' ? null : streamFile(file), {
    headers: { ...fileHeaders(file, immutable), 'Content-Length': String(statSync(file).size) },
  });
}
export function readContained(root: string, name: string) {
  const file = containedFile(root, '/' + name);
  return file && readFileSync(file, 'utf8');
}
