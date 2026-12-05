import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublicRecord, recordPage, type PublicRecord } from '../server/hosted/record-page';

const token = 'a'.repeat(64);
const record: PublicRecord = {
  firstName: 'Ingrid<script>',
  kind: 'night-record',
  value: 5,
  date: '2026-11-14',
  live: false,
  venues: ['Tilt', 'Pigalle & Co'],
};

test('a shared record page carries preview tags, noindex and escaped public fields only', () => {
  const html = recordPage(record, token);
  assert.match(
    html,
    /<meta property="og:title" content="Ingrid&lt;script&gt; set a new record on Gaute"/,
  );
  assert.match(html, /5 different bars in one evening · 14 November 2026/);
  assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
  assert.match(html, /og:image" content="https:\/\/gaute.beer\/brand\/social-card.png"/);
  assert.match(html, /<li>Pigalle &amp; Co<\/li>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /Open in Gaute/);
  assert.doesNotMatch(recordPage({ ...record, venues: [] }, token), /<ol>/);
});

test('a revoked link says the record is no longer shared', () => {
  assert.match(recordPage(null, token), /This record is no longer shared\./);
});

test('the page reads only the public Convex query and rejects malformed tokens locally', async () => {
  const calls: { url: string; body: unknown }[] = [];
  const fetcher = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ status: 'success', value: record }));
  }) as typeof fetch;
  assert.deepEqual(await fetchPublicRecord('http://127.0.0.1:3210', token, fetcher), record);
  assert.deepEqual(calls, [
    {
      url: 'http://127.0.0.1:3210/api/query',
      body: { path: 'records:publicRecord', args: { token }, format: 'json' },
    },
  ]);
  assert.equal(await fetchPublicRecord('http://127.0.0.1:3210', '../etc', fetcher), null);
  assert.equal(calls.length, 1);
  const failing = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
  await assert.rejects(fetchPublicRecord('http://127.0.0.1:3210', token, failing));
});

test('a first-city page names the city only when the server sent it', () => {
  const city: PublicRecord = {
    ...record,
    kind: 'first-city',
    value: 2,
    city: 'bergen',
    venues: [],
  };
  const names = (id: string) => ({ bergen: 'Bergen' })[id];
  const html = recordPage(city, token, names);
  assert.match(html, /First evening in Bergen/);
  assert.match(html, /explored a new city on Gaute/);
  assert.match(html, /New city/);
  assert.match(recordPage({ ...city, city: null }, token, names), /First evening in a new city/);
  assert.match(recordPage({ ...city, city: 'unknown' }, token, names), /a new city/);
});

test('a completed popular route has its own title, chip and stops', () => {
  const html = recordPage(
    { ...record, firstName: 'Ingrid', kind: 'route-completed', value: 3, venues: ['A', 'B', 'C'] },
    token,
  );
  assert.match(html, /<title>Ingrid completed a popular route on Gaute<\/title>/);
  assert.match(html, /Completed a popular 3-stop route · 14 November 2026/);
  assert.match(html, /<span class="chip">Popular route<\/span>/);
  assert.match(html, /<li>C<\/li>/);
});
