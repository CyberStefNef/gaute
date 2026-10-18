import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { VerificationEntry, VerificationFile } from '../server/verification';

type Place = { n: string; a: string; u: string };
const dir = 'evidence/verification-2026-10-16';
const register = JSON.parse(readFileSync(dir + '/oslofokus-register.json', 'utf8')) as {
  data: Place[];
};
const catalogue = JSON.parse(readFileSync(dir + '/catalogue-before.json', 'utf8')) as {
  venues: { id: string; name: string; address: string }[];
};
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/\boslo\b/g, '')
    .replace(/[^a-z0-9]/g, '');
const street = (s: string) => normalize(s.split(',')[0].replace(/\bgt\.?\b/gi, 'gate'));
const readable = (s: string) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#038;|&amp;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
async function main() {
  mkdirSync(dir + '/listings', { recursive: true });
  const matches = catalogue.venues.flatMap((venue) => {
    const candidates = register.data.filter((p) => normalize(p.n) === normalize(venue.name));
    return candidates.length === 1 ? [{ venue, place: candidates[0] }] : [];
  });
  const urls = [...new Set(matches.map((m) => m.place.u.split('#')[0]))],
    pages = new Map<string, { text?: string; error?: string }>();
  const queue = [...urls];
  await Promise.all(
    [0, 1].map(async () => {
      for (;;) {
        const url = queue.shift();
        if (!url) break;
        const file = dir + '/listings/' + createHash('sha256').update(url).digest('hex') + '.html';
        try {
          let text: string;
          if (existsSync(file)) text = readFileSync(file, 'utf8');
          else {
            const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            text = await r.text();
            writeFileSync(file, text);
          }
          pages.set(url, { text });
        } catch (error) {
          pages.set(url, { error: String(error) });
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }),
  );
  const at = new Date().toISOString(),
    entries: VerificationEntry[] = [],
    links: { venueId: string; name: string; address: string; website: string; source: string }[] =
      [];
  for (const { venue, place } of matches) {
    const page = pages.get(place.u.split('#')[0])!,
      entry: VerificationEntry = {
        venueId: venue.id,
        name: venue.name,
        checkedAt: at,
        sources: [],
      };
    if (!page.text) {
      entry.sources.push({
        url: place.u,
        kind: 'listing',
        status: 'unreachable',
        notes: page.error,
      });
      entries.push(entry);
      continue;
    }
    let section = page.text;
    const fragment = place.u.split('#')[1];
    if (fragment) {
      const start = section.indexOf('id="' + fragment + '"');
      section = start >= 0 ? section.slice(start, section.indexOf('</section>', start) + 10) : '';
    }
    const identity = street(place.a) === street(venue.address);
    entry.sources.push({
      url: place.u,
      kind: 'listing',
      status: section ? 'checked' : 'no-data',
      notes:
        'OsloFokus register name match. ' +
        (identity
          ? 'Street address also matches.'
          : 'Address is incomplete or differs; no automatic facts imported.') +
        ' Listing states Google data collected 3 October 2026.',
    });
    if (section && identity) {
      const table = section.match(/<table\b[^>]*class="hours"[^>]*>([\s\S]*?)<\/table>/i)?.[1];
      if (table) {
        const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) =>
          readable(m[1]),
        );
        if (rows.length === 7)
          entry.openingHours = {
            text: rows.join('\n'),
            source: place.u,
            sourceKind: 'listing',
            checkedAt: at,
            notes:
              'OsloFokus republishes Google listing hours collected 3 October 2026. Not confirmed by the venue; holiday hours may differ.',
          };
      }
      const website = section
        .match(/<a\b[^>]*href="(https?:[^"<>]+)"[^>]*>\s*Nettside\s*<\/a>/i)?.[1]
        ?.replace(/&#038;|&amp;/g, '&');
      if (website) {
        entry.corrections = { website };
        entry.correctionSource = place.u;
        links.push({
          venueId: venue.id,
          name: venue.name,
          address: venue.address,
          website,
          source: place.u,
        });
      }
    }
    entries.push(entry);
  }
  const result: VerificationFile = {
    observedAt: at,
    scope: entries.map((e) => e.venueId),
    entries,
  };
  writeFileSync(dir + '/shard-listings.json', JSON.stringify(result, null, 2) + '\n');
  writeFileSync(dir + '/listing-websites.json', JSON.stringify(links, null, 2) + '\n');
  console.log({
    matchedVenues: entries.length,
    pages: urls.length,
    hours: entries.filter((e) => e.openingHours).length,
    websites: links.length,
    unreachable: entries.filter((e) => e.sources[0].status === 'unreachable').length,
  });
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
