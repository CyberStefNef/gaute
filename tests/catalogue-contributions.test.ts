import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, symlinkSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applySubmission, revision } from '../server/hosted/catalogue-contributions';
import { openCatalogueContributions, openPriceProposals } from '../server/hosted/sqlite-files';
import { contributionAPI } from '../server/hosted/contribution-api';
import { publishContribution } from '../scripts/catalogue-contribution-worker';
import { hostedCatalogue } from '../server/hosted/catalogue';
import { syntheticCatalogue } from './fixtures/catalogue';

function fixture(t: any) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-contribution-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = openCatalogueContributions(root);
  t.after(() => store.close());
  const proposals = openPriceProposals(root);
  t.after(() => proposals.close());
  const token = store.issue('test', 'Example contributor', 'contributor');
  const reviewerToken = store.issue('test', 'Example reviewer', 'reviewer');
  const contributor = store.authenticate('Bearer ' + token.token),
    reviewer = store.authenticate('Bearer ' + reviewerToken.token);
  const catalogue = hostedCatalogue(structuredClone(syntheticCatalogue));
  const submission = {
    operation: 'add' as const,
    venue: {
      ...catalogue.venues[0],
      id: 'oslo-example-new',
      name: 'Example new venue',
      address: 'Fabricated new street',
    },
    evidence: [
      { url: 'https://example.invalid/menu', checkedAt: '2026-10-21', note: 'Synthetic evidence' },
    ],
  };
  return {
    root,
    store,
    proposals,
    token,
    reviewerToken,
    contributor,
    reviewer,
    catalogue,
    submission,
  };
}
test('contributor credentials are scoped, private by owner, expiring and independently revocable', (t) => {
  const f = fixture(t),
    otherToken = f.store.issue('test', 'Other contributor', 'contributor'),
    other = f.store.authenticate('Bearer ' + otherToken.token);
  assert.throws(() => f.store.authenticate(), /authentication/);
  const row = f.store.submit(f.contributor, f.catalogue, f.submission, 'submission-1');
  assert.throws(() => f.store.get(other, row.id), /not found/);
  assert.equal(f.store.list(other).length, 0);
  assert.equal(f.store.list(f.reviewer).length, 1);
  assert.throws(() => f.store.review(f.contributor, row.id, 'approve', 'checked'), /permission/);
  f.store.revoke(f.reviewer, f.contributor.id);
  assert.throws(() => f.store.authenticate('Bearer ' + f.token.token), /revoked/);
  f.store.db.prepare('UPDATE contributors SET expires_at=0 WHERE id=?').run(other.id);
  assert.throws(() => f.store.authenticate('Bearer ' + otherToken.token), /expired/);
  const persisted = JSON.stringify(f.store.db.prepare('SELECT * FROM contributors').all());
  assert.ok(!persisted.includes(f.token.token));
});
test('reviewers cannot approve their own drafts and decisions are immutable/idempotent', (t) => {
  const f = fixture(t),
    own = f.store.submit(f.reviewer, f.catalogue, f.submission, 'reviewer-draft');
  assert.throws(() => f.store.review(f.reviewer, own.id, 'approve', 'checked'), /Another reviewer/);
  const row = f.store.submit(f.contributor, f.catalogue, f.submission, 'contributor-draft');
  assert.equal(
    f.store.review(f.reviewer, row.id, 'approve', 'Evidence checked').status,
    'approved',
  );
  assert.equal(
    f.store.review(f.reviewer, row.id, 'approve', 'Evidence checked').status,
    'approved',
  );
  assert.throws(
    () => f.store.review(f.reviewer, row.id, 'reject', 'Changed my mind'),
    /no longer pending/,
  );
});
test('submission retries preserve the original receipt but reject key reuse with new content', (t) => {
  const f = fixture(t),
    first = f.store.submit(f.contributor, f.catalogue, f.submission, 'repeat-request');
  const second = f.store.submit(f.contributor, f.catalogue, f.submission, 'repeat-request');
  assert.equal(second.id, first.id);
  assert.throws(
    () =>
      f.store.submit(
        f.contributor,
        f.catalogue,
        { ...f.submission, venue: { ...f.submission.venue, name: 'Different' } },
        'repeat-request',
      ),
    /different content/,
  );
  assert.equal(f.store.list(f.reviewer).length, 1);
});
test('only a revision-checked target venue changes; unrelated live additions and prices survive', (t) => {
  const f = fixture(t),
    before = f.catalogue.venues[0];
  const update = {
    ...f.submission,
    operation: 'update' as const,
    venue: { ...before, name: 'Corrected synthetic name' },
    expectedRevision: revision(before),
  };
  const current = {
    ...f.catalogue,
    venues: [
      ...f.catalogue.venues,
      { ...f.submission.venue, id: 'oslo-concurrent', name: 'Concurrent example' },
    ],
  };
  const next = applySubmission(current, update);
  assert.deepEqual(next.venues.slice(1), current.venues.slice(1));
  assert.equal(next.venues[0].name, update.venue.name);
  assert.throws(() => applySubmission(next, update), /changed since/);
  assert.throws(
    () => applySubmission(f.catalogue, { ...f.submission, venue: { ...before } }),
    /already exists/,
  );
  assert.throws(
    () =>
      applySubmission(f.catalogue, { ...f.submission, venue: { ...before, id: 'different-id' } }),
    /duplicate/,
  );
});
test('invalid coordinates, unsupported currencies, fabricated guide dates and unknown fields are rejected', (t) => {
  const f = fixture(t);
  for (const changed of [
    { ...f.submission, venue: { ...f.submission.venue, latitude: 0, longitude: 0 } },
    { ...f.submission, venue: { ...f.submission.venue, city: 'not-published' } },
    {
      ...f.submission,
      venue: {
        ...f.submission.venue,
        offers: [{ ...f.submission.venue.offers[0], currency: 'USD' }],
      },
    },
    {
      ...f.submission,
      venue: {
        ...f.submission.venue,
        offers: [{ ...f.submission.venue.offers[0], sourceKind: 'guide' }],
      },
    },
    {
      ...f.submission,
      venue: {
        ...f.submission.venue,
        offers: [{ ...f.submission.venue.offers[0], source: 'javascript:bad' }],
      },
    },
    { ...f.submission, venue: { ...f.submission.venue, secret: 'not public' } },
    {
      ...f.submission,
      venue: {
        ...f.submission.venue,
        offers: [{ ...f.submission.venue.offers[0], secret: 'not public' }],
      },
    },
    { ...f.submission, evidence: [] },
  ])
    assert.throws(() => applySubmission(f.catalogue, changed));
  const unpriced = {
    ...f.submission,
    venue: { ...f.submission.venue, offers: [], latitude: null, longitude: null },
  };
  assert.equal(applySubmission(f.catalogue, unpriced).venues.at(-1)?.offers.length, 0);
});
test('HTTP API enforces owner/reviewer permissions, input limits and no-store responses', async (t) => {
  const f = fixture(t);
  const api = contributionAPI({
    store: () => f.store,
    proposals: () => f.proposals,
    catalogue: () => f.catalogue,
  });
  const call = (url: string, token = f.token.token, method = 'GET', body?: any) =>
    api.request('http://localhost' + url, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'http-request-1',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  assert.equal((await api.request('http://localhost/me')).status, 401);
  assert.equal((await call('/credentials')).status, 403);
  assert.equal((await call('/me')).headers.get('cache-control'), 'no-store');
  const created = await call('/submissions', f.token.token, 'POST', f.submission);
  assert.equal(created.status, 201);
  const row = await created.json();
  assert.equal(
    (await call(`/submissions/${row.id}/publish`, f.token.token, 'POST', {})).status,
    403,
  );
  assert.equal(
    (
      await call(`/submissions/${row.id}/review`, f.reviewerToken.token, 'POST', {
        decision: 'approve',
        note: 'Checked',
      })
    ).status,
    200,
  );
  assert.equal(
    (await call(`/submissions/${row.id}/publish`, f.reviewerToken.token, 'POST', {})).status,
    503,
  );
  assert.equal(
    (
      await call('/validate', f.token.token, 'POST', {
        ...f.submission,
        padding: 'x'.repeat(256 * 1024),
      })
    ).status,
    413,
  );
  const lookup = await (await call('/venues/' + f.catalogue.venues[0].id)).json();
  assert.equal(lookup.revision, revision(f.catalogue.venues[0]));
});
test('price suggestions are listed and resolved only by reviewers and publishers', async (t) => {
  const f = fixture(t);
  const venue = f.catalogue.venues.find((v) => v.latitude !== null)!;
  const now = Date.now();
  const { token } = f.proposals.checkIn(
    f.catalogue,
    venue.id,
    { latitude: venue.latitude!, longitude: venue.longitude!, accuracy: 5, timestamp: now },
    now,
  );
  const { id } = f.proposals.propose(f.catalogue, venue.id, token, { ml: 500, price: 89 }, now);
  const api = contributionAPI({
    store: () => f.store,
    proposals: () => f.proposals,
    catalogue: () => f.catalogue,
  });
  const call = (route: string, credential: string, status?: string) =>
    api.request('http://localhost/price-proposals' + route, {
      method: status ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      ...(status ? { body: JSON.stringify({ status }) } : {}),
    });
  assert.equal((await call('', f.token.token)).status, 403);
  assert.equal((await call(`/${id}/resolve`, f.token.token, 'verified')).status, 403);
  const listed = await (await call('', f.reviewerToken.token)).json();
  assert.deepEqual(
    listed.map((row: { id: string }) => row.id),
    [id],
  );
  assert.equal((await call(`/${id}/resolve`, f.reviewerToken.token, 'unknown')).status, 400);
  assert.equal((await call(`/${id}/resolve`, f.reviewerToken.token, 'verified')).status, 200);
  assert.equal((await call(`/${id}/resolve`, f.reviewerToken.token, 'verified')).status, 404);
  assert.deepEqual(await (await call('', f.reviewerToken.token)).json(), []);
});
test('publication merges the active catalogue, handles lost receipts, and retries safely after index failure', async (t) => {
  const f = fixture(t),
    storeDir = path.join(f.root, 'versions'),
    initial = path.join(storeDir, 'initial');
  mkdirSync(initial, { recursive: true });
  const catalogueFile = path.join(f.root, 'active', 'catalogue.json');
  symlinkSync(initial, path.join(f.root, 'active'));
  writeFileSync(path.join(initial, 'catalogue.json'), JSON.stringify(f.catalogue));
  const row = f.store.submit(f.contributor, f.catalogue, f.submission, 'worker-request');
  f.store.review(f.reviewer, row.id, 'approve', 'Checked');
  const asset = (id: string) => ({ path: `releases/test/${id}`, bytes: 1, sha256: 'a'.repeat(64) });
  const manifest = {
    version: 'test',
    createdAt: '2026-10-21',
    resources: asset('resources.zip'),
    overview: asset('overview.pmtiles'),
    cities: Object.fromEntries(f.catalogue.cities!.map((c) => [c.id, asset(c.id + '.pmtiles')])),
    cityBounds: Object.fromEntries(f.catalogue.cities!.map((c) => [c.id, c.bounds])),
  };
  let fail = true,
    imports = 0;
  const options = {
    dataDir: f.root,
    id: row.id,
    actorId: f.reviewer.id,
    catalogueFile,
    storeDir,
    activeLink: path.join(f.root, 'active'),
    loadMapManifest: async () => manifest,
    importVenues: async () => {
      imports++;
      if (fail) {
        fail = false;
        throw Error('simulated index outage');
      }
    },
  };
  await assert.rejects(() => publishContribution(options), /outage/);
  assert.deepEqual(JSON.parse(readFileSync(catalogueFile, 'utf8')), f.catalogue);
  assert.equal(f.store.get(f.reviewer, row.id).status, 'publishing');
  const result = await publishContribution(options);
  assert.equal(result.status, 'published');
  const active = JSON.parse(readFileSync(catalogueFile, 'utf8'));
  assert.equal(active.venues.length, f.catalogue.venues.length + 1);
  const count = imports;
  await publishContribution(options);
  assert.equal(imports, count, 'published replay does no import');
  f.store.db
    .prepare("UPDATE contributions SET status='publishing',published_at=NULL WHERE id=?")
    .run(row.id);
  assert.equal((await publishContribution(options)).status, 'published');
  assert.equal(imports, count, 'lost receipt recovers without duplicate imports');
});

test('updates preserve unchanged legacy evidence without fabricating a new observation', (t) => {
  const f = fixture(t),
    current = structuredClone(f.catalogue.venues[0]);
  current.offers[0] = {
    ...current.offers[0],
    sourceKind: 'imported',
    checkedAt: '2020-01-01T12:00:00Z',
  };
  delete current.offers[0].source;
  const catalogue = { ...f.catalogue, venues: [current] };
  const update = {
    ...f.submission,
    operation: 'update' as const,
    expectedRevision: revision(current),
    venue: { ...current, name: 'Corrected synthetic branch' },
  };
  const next = applySubmission(catalogue, update);
  assert.deepEqual(next.venues[0].offers, current.offers);
  assert.throws(
    () =>
      applySubmission(catalogue, {
        ...update,
        venue: { ...update.venue, offers: [{ ...current.offers[0], price: 999 }] },
      }),
    /source URL/,
  );
});

test('current GitHub writers publish automatically without issued credentials or human review', async (t) => {
  const f = fixture(t);
  const token = 'gho_' + 'x'.repeat(36);
  let canWrite = true,
    imports = 0;
  const githubFetch = (async (url: any) =>
    Response.json(
      String(url).endsWith('/user')
        ? { id: 123, login: 'example-writer', type: 'User' }
        : { id: 1424537051, full_name: 'CyberStefNef/gaute', permissions: { push: canWrite } },
    )) as typeof fetch;
  const api = contributionAPI({
    store: () => f.store,
    proposals: () => f.proposals,
    catalogue: () => f.catalogue,
    githubFetch,
    publish: async (id, actorId) => {
      const actor = f.store.authenticateActor(actorId),
        row = f.store.get(actor, id);
      assert.equal(actor.role, 'publisher');
      if (row.status !== 'published') {
        assert.equal(row.status, 'approved');
        imports++;
        return f.store.recordPublished(actor, id);
      }
      return row;
    },
  });
  const call = (route: string, body?: unknown) =>
    api.request('http://localhost' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'github-request-1',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  assert.equal((await call('/me')).status, 200);
  assert.equal((await call('/credentials')).status, 403);
  const response = await call('/submissions', f.submission);
  assert.equal(response.status, 201);
  const row = await response.json();
  assert.equal(row.status, 'published');
  assert.equal((await (await call('/submissions', f.submission)).json()).id, row.id);
  assert.equal(imports, 1);
  assert.equal(
    (await call('/submissions/' + row.id + '/review', { decision: 'approve', note: 'Unnecessary' }))
      .status,
    403,
  );
  const serialized =
    JSON.stringify(f.store.db.prepare('SELECT * FROM contributors').all()) +
    JSON.stringify(f.store.db.prepare('SELECT * FROM github_contributors').all());
  assert.ok(!serialized.includes(token));
  const bound = f.store.githubActor({ id: 123, login: 'renamed-writer' });
  assert.equal(bound.id, row.owner_id);
  assert.notEqual(f.store.githubActor({ id: 124, login: 'other-writer' }).id, bound.id);
  assert.equal(f.store.list(f.store.githubActor({ id: 124, login: 'other-writer' })).length, 0);
  canWrite = false;
  assert.equal((await call('/me')).status, 403);
  assert.equal((await call('/submissions', f.submission)).status, 403);
  assert.equal(imports, 1);
  f.store.db.prepare('UPDATE contributors SET expires_at=0 WHERE id=?').run(bound.id);
  assert.throws(() => f.store.publisher(bound), /expired/);
});

test('automatic GitHub publication resumes an interrupted request and serializes concurrent changes', async (t) => {
  const f = fixture(t),
    token = 'gho_' + 'x'.repeat(36);
  let fail = true,
    active = 0,
    maximum = 0;
  const api = contributionAPI({
    store: () => f.store,
    proposals: () => f.proposals,
    catalogue: () => f.catalogue,
    githubFetch: (async (url: any) =>
      Response.json(
        String(url).endsWith('/user')
          ? { id: 123, login: 'example-writer', type: 'User' }
          : { id: 1424537051, full_name: 'CyberStefNef/gaute', permissions: { push: true } },
      )) as typeof fetch,
    publish: async (id, actorId) => {
      if (fail) {
        fail = false;
        throw Error('Simulated publisher interruption');
      }
      active++;
      maximum = Math.max(maximum, active);
      try {
        await new Promise((r) => setTimeout(r, 20));
        return f.store.recordPublished(f.store.authenticateActor(actorId), id);
      } finally {
        active--;
      }
    },
  });
  const call = (key: string, input: unknown) =>
    api.request('http://localhost/submissions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(input),
    });
  assert.equal((await call('interrupted-request', f.submission)).status, 503);
  const pending = f.store.db.prepare('SELECT id,status FROM contributions').get()!;
  assert.equal(pending.status, 'approved');
  const response = await call('interrupted-request', f.submission);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).id, pending.id);
  const others = await Promise.all(
    [1, 2].map((n) =>
      call('parallel-request-' + n, {
        ...f.submission,
        venue: {
          ...f.submission.venue,
          id: 'oslo-parallel-' + n,
          name: 'Parallel synthetic ' + n,
          address: 'Synthetic street ' + n,
        },
      }),
    ),
  );
  assert.ok(others.every((r) => r.status === 201));
  assert.equal(maximum, 1);
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM contributions').get()!.n, 3);
});

test('an unchanged submission retry keeps its receipt after the live legacy evidence changes', (t) => {
  const f = fixture(t),
    current = structuredClone(f.catalogue.venues[0]);
  current.offers[0] = { ...current.offers[0], sourceKind: 'imported' };
  delete current.offers[0].source;
  const catalogue = { ...f.catalogue, venues: [current] };
  const draft = {
    ...f.submission,
    operation: 'update' as const,
    expectedRevision: revision(current),
    venue: { ...current, name: 'Corrected branch' },
  };
  const receipt = f.store.submit(f.contributor, catalogue, draft, 'legacy-retry');
  const newer = {
    ...catalogue,
    venues: [
      { ...current, offers: [{ ...current.offers[0], price: current.offers[0].price + 1 }] },
    ],
  };
  assert.throws(() => applySubmission(newer, draft), /source URL/);
  assert.equal(f.store.submit(f.contributor, newer, draft, 'legacy-retry').id, receipt.id);
  assert.throws(
    () => f.store.submit(f.contributor, newer, { ...draft, evidence: [] }, 'legacy-retry'),
    /different content/,
  );
});

test('a concurrent venue edit stops an approved publication before any index import', async (t) => {
  const f = fixture(t),
    active = path.join(f.root, 'active'),
    initial = path.join(f.root, 'initial');
  mkdirSync(initial);
  symlinkSync(initial, active);
  const old = f.catalogue.venues[0];
  const update = {
    ...f.submission,
    operation: 'update' as const,
    expectedRevision: revision(old),
    venue: { ...old, name: 'Draft correction' },
  };
  const row = f.store.submit(f.contributor, f.catalogue, update, 'concurrent-draft');
  f.store.review(f.reviewer, row.id, 'approve', 'Checked');
  const concurrent = {
    ...f.catalogue,
    venues: f.catalogue.venues.map((v) =>
      v.id === old.id ? { ...v, address: 'Concurrent independent correction' } : v,
    ),
  };
  const file = path.join(active, 'catalogue.json');
  writeFileSync(file, JSON.stringify(concurrent));
  let imports = 0;
  await assert.rejects(
    () =>
      publishContribution({
        dataDir: f.root,
        id: row.id,
        actorId: f.reviewer.id,
        catalogueFile: file,
        activeLink: active,
        storeDir: path.join(f.root, 'versions'),
        importVenues: async () => {
          imports++;
        },
      }),
    /changed since/,
  );
  assert.equal(imports, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), concurrent);
  assert.equal(f.store.get(f.reviewer, row.id).status, 'conflict');
  f.store.db
    .prepare('UPDATE contributors SET revoked_at=? WHERE id=?')
    .run(Date.now(), f.reviewer.id);
  await assert.rejects(
    () =>
      publishContribution({
        dataDir: f.root,
        id: row.id,
        actorId: f.reviewer.id,
        catalogueFile: file,
        activeLink: active,
        storeDir: path.join(f.root, 'versions'),
        importVenues: async () => {
          imports++;
        },
      }),
    /expired or revoked/,
  );
  assert.equal(imports, 0);
});
