import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync, chownSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Catalogue, Venue } from '../../src/lib/domain';
import { hostedCatalogue } from './catalogue';
import { catalogueVenue } from '../../src/lib/catalogue-fields';

export class ContributionError extends Error {
  constructor(
    message: string,
    public status: 400 | 401 | 403 | 404 | 409 | 429 | 503 = 400,
  ) {
    super(message);
  }
}
function fail(message: string, status: ContributionError['status'] = 400): never {
  throw new ContributionError(message, status);
}
export function revision(value: unknown): string {
  function sorted(v: any): any {
    return Array.isArray(v)
      ? v.map(sorted)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((key) => [key, sorted(v[key])]),
          )
        : v;
  }
  return createHash('sha256')
    .update(JSON.stringify(sorted(value)))
    .digest('hex');
}
const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');
export type Contributor = {
  id: string;
  name: string;
  role: 'contributor' | 'reviewer' | 'publisher';
};
export type Submission = {
  operation: 'add' | 'update';
  venue: Venue;
  expectedRevision?: string;
  evidence: { url: string; checkedAt: string; note: string }[];
};
export function publicURL(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}
function date(value: unknown) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value &&
    Date.parse(value) <= Date.now() + 86400_000
  );
}
export function validateSubmission(catalogue: Catalogue, input: unknown): Submission {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    fail('Submission must be an object.');
  const s = input as Submission;
  if (
    Object.keys(s).some(
      (key) => !['operation', 'venue', 'expectedRevision', 'evidence'].includes(key),
    )
  )
    fail('Unknown submission field.');
  if (!['add', 'update'].includes(s.operation) || !s.venue || typeof s.venue !== 'object')
    fail('Provide an add or update with a venue.');
  if (typeof s.venue.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$/.test(s.venue.id))
    fail('Invalid venue ID.');
  if (!s.venue.city || !catalogue.cities?.some((city) => city.id === s.venue.city))
    fail('Choose an existing published city. New cities require map preparation first.');
  if (
    typeof s.venue.name !== 'string' ||
    !s.venue.name.trim() ||
    s.venue.name.length > 200 ||
    typeof s.venue.address !== 'string' ||
    s.venue.address.length > 500
  )
    fail('Provide a venue name and address.');
  if (
    !Array.isArray(s.venue.offers) ||
    (s.venue.unsizedPrices !== undefined && !Array.isArray(s.venue.unsizedPrices)) ||
    s.venue.offers.length > 100 ||
    (s.venue.unsizedPrices?.length ?? 0) > 100
  )
    fail('At most 100 offers or unsized quotes are allowed.');
  if (Object.keys(s.venue).some((key) => !(key in catalogueVenue(s.venue))))
    fail('Unknown venue field. Keep research in evidence, not client fields.');
  const quoteIds = new Set<string>();
  const previous =
    s.operation === 'update'
      ? catalogue.venues.find((venue) => venue.id === s.venue.id)
      : undefined;
  for (const offer of [...s.venue.offers, ...(s.venue.unsizedPrices ?? [])]) {
    if (!offer || typeof offer.id !== 'string' || !offer.id || quoteIds.has(offer.id))
      fail('Offer IDs must be unique.');
    quoteIds.add(offer.id);
    const old = [...(previous?.offers ?? []), ...(previous?.unsizedPrices ?? [])].find(
      (value) => value.id === offer.id,
    );
    if (old && revision(old) === revision(offer)) continue;
    if (
      ('priceEstimate' in offer && offer.priceEstimate) ||
      ('volumeEstimate' in offer && offer.volumeEstimate)
    )
      fail(
        'Submit literal prices and evidenced volumes. Existing estimates may only be preserved unchanged.',
      );
    if (
      offer &&
      Object.keys(offer).some(
        (key) =>
          ![
            'id',
            'beer',
            'beerTypeId',
            'menuBeer',
            'price',
            'currency',
            'ml',
            'checkedAt',
            'condition',
            'source',
            'sourceKind',
            'sourcePublishedAt',
            'sourceObservedAt',
            'sourceDateUnknown',
            'priceEstimate',
            'volumeEstimate',
          ].includes(key),
      )
    )
      fail('Unknown offer field.');
    if (
      !['menu', 'guide'].includes(offer.sourceKind) ||
      !publicURL(offer.source) ||
      !date(offer.checkedAt)
    )
      fail('Each price needs a menu/guide source URL and a valid inspection date.');
    if (
      (offer.sourcePublishedAt !== undefined && !date(offer.sourcePublishedAt)) ||
      (offer.sourceObservedAt !== undefined && !date(offer.sourceObservedAt))
    )
      fail('Invalid source date.');
    if (
      offer.sourceKind === 'guide' &&
      !offer.sourceDateUnknown &&
      !date(offer.sourceObservedAt) &&
      !date(offer.sourcePublishedAt)
    )
      fail('Guide prices need their actual observation/publication date or sourceDateUnknown.');
  }
  if (s.venue.googleMapsUrl && !publicURL(s.venue.googleMapsUrl)) fail('Invalid Maps URL.');
  if (
    s.venue.googlePlaceId !== undefined &&
    (typeof s.venue.googlePlaceId !== 'string' || s.venue.googlePlaceId.length > 200)
  )
    fail('Invalid Google Place ID.');
  for (const [field, keys] of [
    ['access', ['type', 'source', 'checkedAt', 'notes']],
    ['availability', ['status', 'source', 'checkedAt', 'notes']],
  ] as const) {
    const value = s.venue[field];
    if (value === undefined) continue;
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).some((key) => !keys.includes(key as never))
    )
      fail('Unknown access or availability field.');
    if (previous?.[field] && revision(previous[field]) === revision(value)) continue;
    if (!publicURL(value.source) || !date(value.checkedAt))
      fail('Access and availability changes need source evidence and an inspection date.');
  }
  if (
    !Array.isArray(s.evidence) ||
    !s.evidence.length ||
    s.evidence.length > 20 ||
    s.evidence.some(
      (e) =>
        !e ||
        !publicURL(e.url) ||
        !date(e.checkedAt) ||
        typeof e.note !== 'string' ||
        e.note.length > 2000,
    )
  )
    fail('Provide 1–20 evidence links, inspection dates and notes.');
  if (s.operation === 'update' && !/^[a-f0-9]{64}$/.test(s.expectedRevision ?? ''))
    fail('Updates require the current venue revision.');
  if (s.operation === 'add' && s.expectedRevision !== undefined)
    fail('Additions cannot replace an existing venue.');
  let venue: Venue;
  try {
    venue = hostedCatalogue({ ...catalogue, venues: [s.venue] }).venues[0];
  } catch {
    fail('Invalid venue, offer, currency, coordinates or access evidence.');
  }
  const city = catalogue.cities!.find((city) => city.id === venue.city)!;
  if (
    venue.offers.some((offer) => offer.currency !== city.currency) ||
    venue.unsizedPrices?.some((offer) => offer.currency !== city.currency)
  )
    fail('Prices must use the venue city currency.');
  if ((venue.latitude === null) !== (venue.longitude === null))
    fail('Provide both coordinates or leave both unknown.');
  if (venue.latitude !== null && venue.longitude !== null) {
    const [w, south, e, n] = city.bounds;
    if (venue.longitude < w || venue.longitude > e || venue.latitude < south || venue.latitude > n)
      fail('Coordinates are outside published city/map coverage.');
  }
  return {
    operation: s.operation,
    venue,
    ...(s.expectedRevision ? { expectedRevision: s.expectedRevision } : {}),
    evidence: s.evidence.map((e) => ({ url: e.url, checkedAt: e.checkedAt, note: e.note })),
  };
}
export function applySubmission(catalogue: Catalogue, input: unknown): Catalogue {
  const submission = validateSubmission(catalogue, input),
    current = catalogue.venues.find((v) => v.id === submission.venue.id);
  if (submission.operation === 'add' && current) fail('Venue ID already exists.', 409);
  if (
    submission.operation === 'update' &&
    (!current || revision(current) !== submission.expectedRevision)
  )
    fail('Venue changed since submission. Fetch its revision and submit a fresh draft.', 409);
  const key = (text: string) =>
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  const duplicate = catalogue.venues.find(
    (v) =>
      v.id !== submission.venue.id &&
      ((v.googlePlaceId && v.googlePlaceId === submission.venue.googlePlaceId) ||
        (v.city === submission.venue.city &&
          key(v.name) === key(submission.venue.name) &&
          key(v.address) === key(submission.venue.address))),
  );
  if (duplicate) fail(`Possible duplicate venue: ${duplicate.id}. Review its identity first.`, 409);
  return hostedCatalogue({
    ...catalogue,
    fetchedAt: new Date().toISOString(),
    venues: current
      ? catalogue.venues.map((v) => (v.id === current.id ? submission.venue : v))
      : [...catalogue.venues, submission.venue],
  });
}
export type StoredSubmission = {
  id: string;
  owner_id: string;
  status: string;
  payload: Submission;
  reviewer_id: string | null;
  review_note: string | null;
  published_at: number | null;
  last_error: string | null;
  created_at: number;
};
export class CatalogueContributions {
  readonly db: DatabaseSync;
  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const databaseFile = path.join(dataDir, 'catalogue-contributions.sqlite');
    const owner = statSync(existsSync(databaseFile) ? databaseFile : dataDir);
    this.db = new DatabaseSync(databaseFile);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS contributors(id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,revoked_at INTEGER);
      CREATE TABLE IF NOT EXISTS contributions(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,request_key TEXT NOT NULL,digest TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,created_at INTEGER NOT NULL,reviewer_id TEXT,review_note TEXT,published_at INTEGER,last_error TEXT,UNIQUE(owner_id,request_key));
      CREATE INDEX IF NOT EXISTS contribution_status ON contributions(status,created_at);
      CREATE INDEX IF NOT EXISTS contribution_owner_status ON contributions(owner_id,status,created_at);
      CREATE TABLE IF NOT EXISTS contribution_audit(id INTEGER PRIMARY KEY,actor_id TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS github_contributors(github_id INTEGER PRIMARY KEY,contributor_id TEXT NOT NULL UNIQUE,login TEXT NOT NULL);
    `);
    for (const suffix of ['', '-wal', '-shm']) {
      const file = path.join(dataDir, 'catalogue-contributions.sqlite' + suffix);
      if (existsSync(file)) {
        // The root publisher may create WAL files while the API is stopped.
        // Preserve the service account's ownership when it starts again.
        if (process.getuid?.() === 0) chownSync(file, owner.uid, owner.gid);
        chmodSync(file, 0o600);
      }
    }
  }
  close() {
    this.db.close();
  }
  authenticateActor(id: string): Contributor {
    const row = this.db
      .prepare(
        'SELECT id,name,role FROM contributors WHERE id=? AND revoked_at IS NULL AND expires_at>?',
      )
      .get(id, Date.now());
    if (!row) fail('Credential expired or revoked.', 401);
    return row as unknown as Contributor;
  }
  githubActor(user: { id: number; login: string }): Contributor {
    return this.transaction(() => {
      const bound = this.db
        .prepare('SELECT contributor_id,login FROM github_contributors WHERE github_id=?')
        .get(user.id);
      const expires = Date.now() + 5 * 60_000;
      if (bound) {
        const id = String(bound.contributor_id);
        const row = this.db.prepare('SELECT revoked_at FROM contributors WHERE id=?').get(id);
        if (!row || row.revoked_at !== null)
          fail('This GitHub contributor has been disabled.', 403);
        this.db
          .prepare("UPDATE contributors SET name=?,role='publisher',expires_at=? WHERE id=?")
          .run(user.login, expires, id);
        this.db
          .prepare('UPDATE github_contributors SET login=? WHERE github_id=?')
          .run(user.login, user.id);
        if (bound.login !== user.login) this.audit(id, 'github-login-renamed', String(user.id));
        return this.authenticateActor(id);
      }
      const id = randomUUID();
      // No reusable Gaute credential is issued for a GitHub identity.
      this.db
        .prepare("INSERT INTO contributors VALUES(?,?,'publisher',?,?,?,NULL)")
        .run(id, user.login, 'github:' + user.id, Date.now(), expires);
      this.db.prepare('INSERT INTO github_contributors VALUES(?,?,?)').run(user.id, id, user.login);
      this.audit(id, 'github-connected', String(user.id));
      return this.authenticateActor(id);
    });
  }
  publisher(actor: Contributor) {
    if (actor.role === 'reviewer') return;
    const binding = this.db
      .prepare('SELECT github_id FROM github_contributors WHERE contributor_id=?')
      .get(actor.id);
    if (actor.role !== 'publisher' || !binding) fail('Publication permission required.', 403);
    this.authenticateActor(actor.id);
  }
  authorizeGithubPublication(actor: Contributor, id: string) {
    if (actor.role !== 'publisher') fail('GitHub publication permission required.', 403);
    this.publisher(actor);
    return this.transaction(() => {
      const row = this.get(actor, id);
      if (row.status === 'pending') {
        this.db
          .prepare(
            "UPDATE contributions SET status='approved',reviewer_id=?,review_note=? WHERE id=? AND status='pending'",
          )
          .run(actor.id, 'Automatically authorized by current GitHub repository write access.', id);
        this.audit(actor.id, 'github-publication-authorized', id);
      } else if (!['approved', 'publishing', 'published'].includes(row.status))
        fail(
          'Submission cannot be published. Reconcile the conflict and submit a new request.',
          409,
        );
      return this.get(actor, id);
    });
  }
  transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  audit(actor: string, action: string, target: string) {
    this.db
      .prepare('INSERT INTO contribution_audit(actor_id,action,target,created_at) VALUES(?,?,?,?)')
      .run(actor, action, target, Date.now());
  }
  recordPublished(actor: Contributor, id: string, recovered = false) {
    this.publisher(actor);
    return this.transaction(() => {
      this.db
        .prepare(
          "UPDATE contributions SET status='published',published_at=?,last_error=NULL WHERE id=?",
        )
        .run(Date.now(), id);
      this.audit(actor.id, recovered ? 'publication-recovered' : 'published', id);
      return this.get(actor, id);
    });
  }
  issue(actor: string, name: string, role: Contributor['role']) {
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 100 ||
      !['contributor', 'reviewer'].includes(role)
    )
      fail('Invalid contributor identity or role.');
    return this.transaction(() => {
      const id = randomUUID(),
        token = randomBytes(32).toString('hex'),
        expiresAt = Date.now() + 90 * 86400_000;
      this.db
        .prepare('INSERT INTO contributors VALUES(?,?,?,?,?,?,NULL)')
        .run(id, name, role, tokenHash(token), Date.now(), expiresAt);
      this.audit(actor, 'credential-issued', id);
      return { id, name, role, token, expiresAt };
    });
  }
  authenticate(authorization?: string | null): Contributor {
    const token = authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!token) fail('Contributor authentication required.', 401);
    const row = this.db
      .prepare(
        'SELECT id,name,role FROM contributors WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?',
      )
      .get(tokenHash(token), Date.now());
    if (!row) fail('Credential expired or revoked.', 401);
    return row as unknown as Contributor;
  }
  reviewer(actor: Contributor) {
    if (actor.role !== 'reviewer') fail('Reviewer permission required.', 403);
  }
  revoke(actor: Contributor, id: string) {
    this.reviewer(actor);
    if (id === actor.id) fail('Use another reviewer to revoke this credential.');
    this.transaction(() => {
      this.db.prepare('UPDATE contributors SET revoked_at=? WHERE id=?').run(Date.now(), id);
      this.audit(actor.id, 'credential-revoked', id);
    });
  }
  get(actor: Contributor, id: string): StoredSubmission {
    const row = this.db.prepare('SELECT * FROM contributions WHERE id=?').get(id);
    if (!row || (actor.role !== 'reviewer' && row.owner_id !== actor.id))
      fail('Submission not found.', 404);
    return { ...row, payload: JSON.parse(String(row.payload)) } as StoredSubmission;
  }
  list(actor: Contributor, status = 'pending') {
    if (
      !['pending', 'approved', 'rejected', 'publishing', 'published', 'conflict'].includes(status)
    )
      fail('Invalid submission status.');
    return this.db
      .prepare(
        `SELECT id,owner_id,status,created_at,reviewer_id,review_note,published_at,last_error FROM contributions WHERE status=? ${actor.role === 'reviewer' ? '' : 'AND owner_id=?'} ORDER BY created_at,id LIMIT 100`,
      )
      .all(...(actor.role === 'reviewer' ? [status] : [status, actor.id]));
  }
  submit(actor: Contributor, catalogue: Catalogue, value: unknown, requestKey: string) {
    if (typeof requestKey !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(requestKey))
      fail('Supply a stable Idempotency-Key (8–80 characters).');
    const digest = revision(value);
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT id,digest FROM contributions WHERE owner_id=? AND request_key=?')
        .get(actor.id, requestKey);
      if (existing) {
        if (existing.digest !== digest)
          fail('Idempotency key was already used for different content.', 409);
        return this.get(actor, String(existing.id));
      }
      // A retry returns its immutable receipt even if live data has changed
      // enough that the original legacy observations would now fail validation.
      const payload = validateSubmission(catalogue, value);
      applySubmission(catalogue, payload);
      const count = this.db
        .prepare(
          "SELECT count(*) AS n FROM contributions WHERE owner_id=? AND (status IN ('pending','approved') OR created_at>?)",
        )
        .get(actor.id, Date.now() - 3600_000)!;
      if (Number(count.n) >= 60)
        fail('Submission quota reached. Resolve existing drafts or retry later.', 429);
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO contributions(id,owner_id,request_key,digest,payload,status,created_at) VALUES(?,?,?,?,?,'pending',?)",
        )
        .run(id, actor.id, requestKey, digest, JSON.stringify(payload), Date.now());
      this.audit(actor.id, 'submitted', id);
      return this.get(actor, id);
    });
  }
  review(actor: Contributor, id: string, decision: 'approve' | 'reject', note: string) {
    this.reviewer(actor);
    return this.transaction(() => {
      const row = this.get(actor, id);
      if (row.owner_id === actor.id)
        fail('Another reviewer must review your own submissions.', 403);
      if (
        !['approve', 'reject'].includes(decision) ||
        typeof note !== 'string' ||
        !note.trim() ||
        note.length > 2000
      )
        fail('Provide an approve/reject decision and a review note.');
      if (row.status !== 'pending') {
        if (
          row.status === (decision === 'approve' ? 'approved' : 'rejected') &&
          row.reviewer_id === actor.id &&
          row.review_note === note
        )
          return this.get(actor, id);
        fail('Submission is no longer pending.', 409);
      }
      this.db
        .prepare(
          "UPDATE contributions SET status=?,reviewer_id=?,review_note=? WHERE id=? AND status='pending'",
        )
        .run(decision === 'approve' ? 'approved' : 'rejected', actor.id, note, id);
      this.audit(actor.id, decision, id);
      return this.get(actor, id);
    });
  }
}
