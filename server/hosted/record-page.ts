/**
 * The public page behind a shared record link (`/r/<token>`). It is a small
 * static document, not the app: chat previews read its Open Graph tags without
 * running scripts, and it never exposes more than the record's public fields.
 */
export type PublicRecord = {
  firstName: string;
  kind: 'night-record' | 'milestone' | 'first-city' | 'route-completed';
  value: number;
  date: string;
  live: boolean;
  /** A city ID, present only after the evening ended. */
  city?: string | null;
  venues: string[];
};
/** Resolves a city ID from the active catalogue; unknown IDs are not shown. */
export type CityName = (id: string) => string | undefined;

const ORIGIN = 'https://gaute.beer';
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );

export function recordText(record: PublicRecord, cityName: CityName = () => undefined) {
  if (record.kind === 'first-city') {
    const city = record.city ? cityName(record.city) : undefined;
    return city ? `First evening in ${city}` : 'First evening in a new city';
  }
  if (record.kind === 'route-completed') return `Completed a popular ${record.value}-stop route`;
  return record.kind === 'night-record'
    ? `${record.value} different bars in one evening`
    : `${record.value} different places explored`;
}
function recordTitle(record: PublicRecord) {
  if (record.kind === 'first-city') return `${record.firstName} explored a new city on Gaute`;
  if (record.kind === 'route-completed')
    return `${record.firstName} completed a popular route on Gaute`;
  return record.kind === 'night-record'
    ? `${record.firstName} set a new record on Gaute`
    : `${record.firstName} reached a milestone on Gaute`;
}
const CHIPS = {
  'night-record': 'New record',
  milestone: 'Milestone',
  'first-city': 'New city',
  'route-completed': 'Popular route',
};
function formatDate(date: string) {
  const parsed = new Date(date + 'T12:00:00Z');
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
}

function page(title: string, description: string, body: string, url: string) {
  const t = escape(title),
    d = escape(description),
    u = escape(url);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${t}</title>
<meta name="description" content="${d}" />
<meta name="robots" content="noindex, nofollow" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Gaute" />
<meta property="og:title" content="${t}" />
<meta property="og:description" content="${d}" />
<meta property="og:url" content="${u}" />
<meta property="og:image" content="${ORIGIN}/brand/social-card.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${t}" />
<meta name="twitter:description" content="${d}" />
<meta name="twitter:image" content="${ORIGIN}/brand/social-card.png" />
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml" />
<style>
:root{--bg:#fff;--fg:#1d1023;--muted:#75647d;--primary:#6a0dad;--accent:#ffd700;--accent-fg:#6a0dad;--border:#e8e0ed}
@media (prefers-color-scheme:dark){:root{--bg:#160b1d;--fg:#f6effa;--muted:#b9a9c3;--primary:#c48af2;--accent-fg:#421366;--border:#42334d}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:560px;margin:0 auto;padding:40px 16px;display:flex;flex-direction:column;gap:16px}
.chip{align-self:flex-start;background:var(--accent);color:var(--accent-fg);border-radius:999px;padding:4px 12px;font-weight:600;font-size:14px}
h1{margin:0;font-size:28px;line-height:1.2}.muted{color:var(--muted);margin:0}
ol{margin:0;padding-left:20px}.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:8px}
a.button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:12px;text-decoration:none;font-weight:600}
a.primary{background:var(--primary);color:var(--bg)}a.secondary{border:1px solid var(--border);color:var(--fg)}
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

const actions = `<div class="actions"><a class="button primary" href="${ORIGIN}/">Open in Gaute</a><a class="button secondary" href="${ORIGIN}/">Get the app</a></div>`;

export function recordPage(
  record: PublicRecord | null,
  token: string,
  cityName: CityName = () => undefined,
) {
  const url = `${ORIGIN}/r/${encodeURIComponent(token)}`;
  if (!record)
    return page(
      'This record is no longer shared',
      'The person who shared this record has stopped sharing it.',
      `<h1>This record is no longer shared.</h1><p class="muted">The link was revoked or has expired.</p>${actions}`,
      url,
    );
  const text = recordText(record, cityName);
  const date = formatDate(record.date);
  const venues = record.venues.length
    ? `<ol>${record.venues.map((venue) => `<li>${escape(venue)}</li>`).join('')}</ol>`
    : '';
  return page(
    recordTitle(record),
    `${text}${date ? ' · ' + date : ''}`,
    `<span class="chip">${CHIPS[record.kind] ?? 'Milestone'}</span>
<h1>${escape(record.firstName)}: ${escape(text)}</h1>
${date ? `<p class="muted">${escape(date)}</p>` : ''}${venues}
<p class="muted">Gaute helps friends plan an evening between bars.</p>${actions}`,
    url,
  );
}

/** Reads the public fields from Convex's HTTP query API. */
export async function fetchPublicRecord(
  convexUrl: string,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<PublicRecord | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const response = await fetcher(new URL('/api/query', convexUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: 'records:publicRecord', args: { token }, format: 'json' }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error('Record lookup failed');
  const body = (await response.json()) as { status?: string; value?: PublicRecord | null };
  if (body.status !== 'success') throw Error('Record lookup failed');
  return body.value ?? null;
}
