import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { playRelease } from '../../src/lib/native-release';

const mime: Record<string, string> = {
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.hbc': 'application/javascript',
  '.pdf': 'application/pdf',
};
// Game pages run in sandboxed srcdoc frames (src/components/game-frame.web.tsx). A
// sandboxed frame may still navigate itself, which would carry what it knows to
// any address; the app's frame-src keeps every frame on its own document.
export const security = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "frame-src 'none'",
};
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
  const size = statSync(file).size;
  return new Response(request.method === 'HEAD' ? null : streamFile(file), {
    headers: {
      ...security,
      'Content-Type':
        path.basename(file) === 'apple-app-site-association'
          ? 'application/json; charset=utf-8'
          : mime[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': String(size),
      'Cache-Control': immutable
        ? 'public, max-age=31536000, immutable'
        : /\.(?:html|webmanifest|xml|txt)$/.test(file) || /\/(?:sw|pwa)\.js$/.test(file)
          ? 'no-cache'
          : 'public, max-age=3600',
    },
  });
}
export function readPlayRelease(file: string) {
  return playRelease(JSON.parse(readFileSync(file, 'utf8')));
}
export function publishedAndroidRelease(file: string) {
  try {
    const release = readPlayRelease(file);
    return Response.json(release, {
      headers: { ...security, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
    });
  } catch {
    return new Response('Android release unavailable', {
      status: 503,
      headers: { ...security, 'Cache-Control': 'no-store' },
    });
  }
}
export function expoUpdate(request: Request, updatesDir: string) {
  const headers: Record<string, string> = {
    ...security,
    'Access-Control-Allow-Origin': '*',
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
    'expo-manifest-filters': '',
    'expo-server-defined-headers': '',
    'Cache-Control': 'private, max-age=0',
  };
  const runtime = request.headers.get('expo-runtime-version'),
    platform = request.headers.get('expo-platform');
  if (
    (platform !== 'android' && platform !== 'ios') ||
    !runtime ||
    !/^[-a-zA-Z0-9_.]+$/.test(runtime)
  )
    return new Response('No compatible native runtime', { status: 406, headers });
  const platformRoot = platform === 'ios' ? path.join(updatesDir, 'ios') : updatesDir;
  const runtimeFile = containedFile(platformRoot, '/runtimes/' + runtime + '.json');
  const file =
    containedFile(platformRoot, '/rollbacks/' + runtime + '.json') ||
    runtimeFile ||
    containedFile(platformRoot, '/current.json');
  if (!file) return new Response(null, { status: 204, headers });
  try {
    const update = JSON.parse(readFileSync(file, 'utf8')) as {
      manifest?: string;
      directive?: string;
      signature: string;
    };
    if (
      typeof update.signature !== 'string' ||
      !update.signature ||
      !/^[-A-Za-z0-9+/=_]+$/.test(update.signature)
    )
      throw Error('Invalid update signature');
    if (typeof update.directive === 'string') {
      const directive = JSON.parse(update.directive);
      if (
        directive.type !== 'rollBackToEmbedded' ||
        !Number.isFinite(Date.parse(directive.parameters?.commitTime)) ||
        directive.extra?.runtimeVersion !== runtime ||
        directive.extra?.platform !== platform
      )
        throw Error('Invalid rollback directive');
      const acceptsMultipart = (request.headers.get('accept') || '*/*').split(',').some((part) => {
        const [mime, ...parameters] = part.trim().toLowerCase().split(';');
        return (
          ['multipart/mixed', 'multipart/*', '*/*'].includes(mime.trim()) &&
          !parameters.some((value) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(value))
        );
      });
      if (!acceptsMultipart) return new Response(null, { status: 406, headers });
      // Directives use a signed MIME part; application/expo+json only supports manifests.
      const boundary = 'gaute-ota-directive';
      const body = [
        `--${boundary}`,
        'Content-Disposition: form-data; name="directive"',
        'Content-Type: application/json',
        `expo-signature: sig="${update.signature}", keyid="main", alg="rsa-v1_5-sha256"`,
        '',
        update.directive,
        `--${boundary}--`,
        '',
      ].join('\r\n');
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: { ...headers, 'Content-Type': `multipart/mixed; boundary="${boundary}"` },
      });
    }
    const manifest = typeof update.manifest === 'string' ? JSON.parse(update.manifest) : null;
    if (
      !manifest ||
      manifest.runtimeVersion !== runtime ||
      manifest.metadata?.platform !== platform
    )
      return new Response(null, { status: 204, headers });
    return new Response(request.method === 'HEAD' ? null : update.manifest, {
      headers: {
        ...headers,
        'Content-Type': 'application/expo+json',
        'expo-signature': `sig="${update.signature}", keyid="main", alg="rsa-v1_5-sha256"`,
      },
    });
  } catch {
    return new Response('Update unavailable', { status: 503, headers });
  }
}
