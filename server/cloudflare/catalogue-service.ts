import { DurableObject } from 'cloudflare:workers';
import { createHash } from 'node:crypto';
import type { Catalogue } from '../../src/lib/domain';
import { venueIndexWithRedirects } from '../../src/lib/venue-id';
import { createApp, type LoadedCatalogue } from '../hosted/app';
import { hostedCatalogue } from '../hosted/catalogue';
import { assertCitiesRetained, assertMapCoverage } from '../hosted/catalogue-activation';
import { CatalogueContributions } from '../hosted/catalogue-contributions';
import { publishSubmission } from '../hosted/contribution-publication';
import { PacketCache } from '../hosted/packet-cache';
import { PriceProposals } from '../hosted/price-proposals';
import type { SqlDatabase } from '../hosted/sql';
import { assetFiles, bucketFiles } from './files';
import { venueIndexChanges, type VenueIndexChanges } from './venue-index';

const POINTER = 'catalogue/current.json';
const catalogueKey = (hash: string) => `catalogue/${hash}.json`;
/** How long an operator's full publication may take to appear here. */
const POINTER_MAX_AGE = 30_000;
/** The object has 128 MB; the parsed catalogue already uses a good part of it. */
const PACKET_BYTES = 24 * 1024 * 1024;

/**
 * Everything that reads or changes the catalogue runs in this one object: it
 * keeps the parsed catalogue in memory, which a plain Worker request has no CPU
 * time for, and its SQLite storage holds price suggestions and contributions.
 */
export class CatalogueService extends DurableObject {
  private loaded?: LoadedCatalogue;
  private checkedAt = 0;
  private loading?: Promise<LoadedCatalogue>;
  private proposals?: PriceProposals;
  private contributions?: CatalogueContributions;
  private app = createApp({
    ...assetFiles(this.env),
    ...bucketFiles(this.env),
    catalogue: () => this.catalogue(),
    proposals: () => (this.proposals ??= new PriceProposals(this.database())),
    contributions: () => this.store(),
    publish: (id, actorId) =>
      publishSubmission({
        store: this.store(),
        id,
        actorId,
        active: async () => (await this.catalogue(0)).data,
        activate: (next) => this.activate(next),
      }),
  });

  fetch(request: Request) {
    return this.app.fetch(request);
  }
  /** Price suggestions and contributions exist only here; the rest is in the bucket. */
  async backup(date = new Date()) {
    const { sql } = this.ctx.storage;
    // Cloudflare keeps its own bookkeeping in tables that start with _cf_.
    const names = sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .toArray()
      .map((row) => String(row.name))
      .filter((name) => !/^(?:_cf_|sqlite_)/.test(name));
    const tables = Object.fromEntries(
      names.map((name) => [name, sql.exec(`SELECT * FROM "${name}"`).toArray()]),
    );
    await this.env.BACKUPS.put(
      `service/${date.toISOString().slice(0, 10)}.json`,
      JSON.stringify(tables),
    );
  }
  private store() {
    return (this.contributions ??= new CatalogueContributions(this.database()));
  }
  private database(): SqlDatabase {
    const { storage } = this.ctx;
    return {
      exec: (sql) => void storage.sql.exec(sql),
      prepare: (sql) => ({
        get: (...values) => storage.sql.exec(sql, ...values).toArray()[0],
        all: (...values) => storage.sql.exec(sql, ...values).toArray(),
        run: (...values) => void storage.sql.exec(sql, ...values),
      }),
      transaction: (action) => storage.transactionSync(action),
      close: () => {},
    };
  }
  private async catalogue(maxAge = POINTER_MAX_AGE): Promise<LoadedCatalogue> {
    if (this.loaded && Date.now() - this.checkedAt < maxAge) return this.loaded;
    return (this.loading ??= this.load().finally(() => (this.loading = undefined)));
  }
  private async load(): Promise<LoadedCatalogue> {
    const pointer = await this.env.FILES.get(POINTER);
    if (!pointer) throw Error('No catalogue has been published');
    const { hash } = JSON.parse(await pointer.text()) as { hash: string };
    if (this.loaded?.hash !== hash) {
      const file = await this.env.FILES.get(catalogueKey(hash));
      if (!file) throw Error('The active catalogue is missing');
      // Release the previous publication before parsing the next one.
      this.loaded = undefined;
      const data = hostedCatalogue(JSON.parse(await file.text()));
      this.loaded = { data, hash, packets: new PacketCache(PACKET_BYTES) };
    }
    this.checkedAt = Date.now();
    return this.loaded!;
  }
  /** The contribution API serializes publications, so only one runs at a time. */
  private async activate(next: Catalogue) {
    const active = (await this.catalogue(0)).data;
    const maps = await this.env.FILES.get('maps/manifest.json');
    if (!maps) throw Error('Published map coverage is unavailable');
    assertCitiesRetained(active, next);
    assertMapCoverage(next, JSON.parse(await maps.text()));
    const text = JSON.stringify(next);
    const hash = createHash('sha256').update(text).digest('hex');
    const before = venueIndexWithRedirects(active.venues);
    const after = venueIndexWithRedirects(next.venues);
    await this.env.FILES.put(catalogueKey(hash), text);
    try {
      await this.updateVenueIndex(venueIndexChanges(before, after));
      await this.env.FILES.put(POINTER, JSON.stringify({ hash }));
    } catch (error) {
      // Two stores cannot change atomically. Return the index to the catalogue
      // that is still active.
      await this.updateVenueIndex(venueIndexChanges(after, before));
      throw error;
    }
    this.loaded = { data: next, hash, packets: new PacketCache(PACKET_BYTES) };
    this.checkedAt = Date.now();
  }
  private async updateVenueIndex(changes: VenueIndexChanges) {
    if (!changes.set.length && !changes.remove.length) return;
    const response = await fetch(this.env.CONVEX_URL + '/api/mutation', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Convex ' + this.env.CONVEX_DEPLOY_KEY,
      },
      body: JSON.stringify({ path: 'venueIndex:apply', args: changes, format: 'json' }),
      signal: AbortSignal.timeout(30_000),
    });
    const result = (await response.json().catch(() => null)) as { status?: string } | null;
    if (!response.ok || result?.status !== 'success')
      throw Error('The venue index could not be updated: HTTP ' + response.status);
  }
}
