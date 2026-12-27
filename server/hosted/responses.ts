import path from 'node:path';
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
/** Headers for one public file, identical on every host. */
export function fileHeaders(file: string, immutable = false): Record<string, string> {
  return {
    ...security,
    'Content-Type':
      path.posix.basename(file) === 'apple-app-site-association'
        ? 'application/json; charset=utf-8'
        : mime[path.posix.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': immutable
      ? 'public, max-age=31536000, immutable'
      : /\.(?:html|webmanifest|xml|txt)$/.test(file) || /\/(?:sw|pwa)\.js$/.test(file)
        ? 'no-cache'
        : 'public, max-age=3600',
  };
}
export function publishedAndroidRelease(text: string | undefined) {
  try {
    const release = playRelease(JSON.parse(text!));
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
/** `read` returns a signed payload by its path below the updates root, if it exists. */
export async function expoUpdate(
  request: Request,
  read: (name: string) => string | undefined | Promise<string | undefined>,
) {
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
  const root = platform === 'ios' ? 'ios/' : '';
  const file =
    (await read(`${root}rollbacks/${runtime}.json`)) ??
    (await read(`${root}runtimes/${runtime}.json`)) ??
    (await read(`${root}current.json`));
  if (!file) return new Response(null, { status: 204, headers });
  try {
    const update = JSON.parse(file) as {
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
