import type { HostedPlatform } from '../hosted/app';
import { fileHeaders } from '../hosted/responses';

/** The web export, published with the Worker as static assets. */
export function assetFiles(
  env: Pick<GauteEnv, 'ASSETS'>,
): Pick<HostedPlatform, 'template' | 'webFile'> {
  const asset = (pathname: string, method = 'GET') =>
    env.ASSETS.fetch(new Request('https://assets.local' + pathname, { method }));
  let template: Promise<string> | undefined;
  return {
    template: () =>
      (template ??= asset('/.app-template.html').then((response) => {
        if (response.ok) return response.text();
        template = undefined;
        throw Error('The app template is unavailable');
      })),
    async webFile(request, pathname, immutable) {
      // Hidden files stay private, except the two app-link associations.
      let name;
      try {
        name = decodeURIComponent(pathname);
      } catch {
        return;
      }
      const association =
        name === '/.well-known/assetlinks.json' ||
        name === '/.well-known/apple-app-site-association';
      if (name.includes('\\') || (!association && /\/\./.test(name))) return;
      const response = await asset(pathname, request.method);
      if (!response.ok) return;
      const headers = new Headers(fileHeaders(name, immutable));
      const length = response.headers.get('Content-Length');
      if (length) headers.set('Content-Length', length);
      return new Response(response.body, { headers });
    },
  };
}
/** Signed app updates and Play release metadata, published to the bucket. */
export function bucketFiles(
  env: Pick<GauteEnv, 'FILES'>,
): Pick<HostedPlatform, 'playRelease' | 'updateFile' | 'updateAsset'> {
  const text = async (key: string) => (await env.FILES.get(key))?.text();
  return {
    playRelease: () => text('play-release.json'),
    updateFile: (name) => text('updates/' + name),
    async updateAsset(request, name) {
      const file = await env.FILES.get('updates/assets/' + name);
      if (!file) return;
      return new Response(request.method === 'HEAD' ? null : file.body, {
        headers: { ...fileHeaders(name, true), 'Content-Length': String(file.size) },
      });
    },
  };
}

const mapHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, If-Match',
  'Access-Control-Expose-Headers': 'ETag, Content-Range, Accept-Ranges, Content-Length',
};
/** Downloadable maps, read whole by the apps and in byte ranges by the website. */
export async function mapFile(request: Request, env: Pick<GauteEnv, 'FILES'>, pathname: string) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: mapHeaders });
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response('Method not allowed', {
      status: 405,
      headers: { ...mapHeaders, Allow: 'GET, HEAD, OPTIONS' },
    });
  const missing = () => new Response('Not found', { status: 404, headers: mapHeaders });
  let key;
  try {
    key = 'maps/' + decodeURIComponent(pathname);
  } catch {
    return missing();
  }
  const headers = new Headers({
    ...mapHeaders,
    'Accept-Ranges': 'bytes',
    'Content-Type': fileHeaders(key)['Content-Type'],
    // A release directory never changes once published; the manifest does.
    'Cache-Control': key.startsWith('maps/releases/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  });
  const range = /^bytes=(?:\d+-\d*|-\d+)$/.test(request.headers.get('Range') ?? '');
  const file =
    request.method === 'HEAD' && !range
      ? await env.FILES.head(key)
      : await env.FILES.get(key, {
          onlyIf: request.headers,
          ...(range ? { range: request.headers } : {}),
        }).catch(async (error: unknown) => {
          // R2 rejects a range that starts after the end of the file.
          const size = (await env.FILES.head(key))?.size;
          if (!range || size === undefined) throw error;
          return { unsatisfiable: size };
        });
  if (!file) return missing();
  const start = Number(/^bytes=(\d+)-/.exec(request.headers.get('Range') ?? '')?.[1] ?? 0);
  const size = 'unsatisfiable' in file ? file.unsatisfiable : file.size;
  if ('unsatisfiable' in file || (range && start >= size)) {
    headers.set('Content-Range', 'bytes */' + size);
    headers.set('Cache-Control', 'no-store');
    return new Response(null, { status: 416, headers });
  }
  headers.set('ETag', file.httpEtag);
  headers.set('Last-Modified', file.uploaded.toUTCString());
  const body = 'body' in file ? (file as R2ObjectBody).body : undefined;
  if (request.method === 'GET' && !body) {
    const changed = request.headers.has('If-Match') || request.headers.has('If-Unmodified-Since');
    if (changed) headers.set('Cache-Control', 'no-store');
    return new Response(null, { status: changed ? 412 : 304, headers });
  }
  if (range && file.range) {
    const offset = file.range.offset ?? file.size - file.range.suffix!;
    const length = file.range.length ?? file.size - offset;
    headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${file.size}`);
    headers.set('Content-Length', String(length));
    return new Response(request.method === 'HEAD' ? null : body, { status: 206, headers });
  }
  headers.set('Content-Length', String(file.size));
  return new Response(body ?? null, { headers });
}
