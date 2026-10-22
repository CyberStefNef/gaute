import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { androidRelease } from '../../src/lib/native-release';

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
  '.apk': 'application/vnd.android.package-archive',
};
const security = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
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
export function apkDownload(request: Request, file: string) {
  let size: number;
  try {
    const stat = statSync(file);
    if (!stat.isFile()) throw Error();
    size = stat.size;
  } catch {
    return new Response('Download unavailable', { status: 503, headers: security });
  }
  const invalid = () =>
    new Response(null, {
      status: 416,
      headers: { ...security, 'Content-Range': 'bytes */' + size, 'Accept-Ranges': 'bytes' },
    });
  let start = 0,
    end = size - 1,
    status = 200;
  const range = request.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1] && !m[2])) return invalid();
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    } else {
      const suffix = Number(m[2]);
      if (!Number.isSafeInteger(suffix) || suffix <= 0) return invalid();
      start = Math.max(0, size - suffix);
    }
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      start > end ||
      start >= size
    )
      return invalid();
    status = 206;
  }
  // A whole file streams directly from disk. Keep the release filename when it
  // matches the configured artifact, otherwise use the artifact's safe basename.
  const filename = path.basename(file).replace(/[^a-zA-Z0-9_.-]/g, '_');
  return new Response(request.method === 'HEAD' ? null : streamFile(file, start, end), {
    status,
    headers: {
      ...security,
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="' + filename + '"',
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      ...(status === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    },
  });
}
export function publishedAndroidRelease(file: string) {
  try {
    const apk = realpathSync(file);
    if (!statSync(apk).isFile()) throw Error();
    const release = androidRelease(
      JSON.parse(readFileSync(path.join(path.dirname(apk), 'native-release.json'), 'utf8')),
    );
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
    // Before iOS updates were introduced, signed Android runtime files omitted
    // platform metadata. Preserve those exact manifests and signatures only in
    // their existing Android runtime namespace; never infer an iOS platform.
    const legacyAndroid =
      platform === 'android' && file === runtimeFile && manifest?.metadata?.platform === undefined;
    if (
      !manifest ||
      manifest.runtimeVersion !== runtime ||
      (manifest.metadata?.platform !== platform && !legacyAndroid)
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
