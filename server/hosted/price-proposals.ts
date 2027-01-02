import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Catalogue } from '../../src/lib/domain';
import type { SqlDatabase } from './sql';
import { cityForVenue } from '../../src/lib/cities';
import { resolveProposalBeer } from '../../src/lib/proposal-beers';
import type { Position } from '../../src/lib/location-accuracy';
import {
  CHECK_IN_TTL,
  validatePriceCheckIn,
  validatePriceProposal,
  type PriceProposalInput,
} from '../../src/lib/price-proposals';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export class PriceProposals {
  constructor(private readonly db: SqlDatabase) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS price_check_ins (
        token_hash TEXT PRIMARY KEY, venue_id TEXT NOT NULL, created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL, proposal_id TEXT
      );
      CREATE INDEX IF NOT EXISTS check_in_venue ON price_check_ins(venue_id, created_at);
      CREATE TABLE IF NOT EXISTS price_proposals (
        id TEXT PRIMARY KEY, venue_id TEXT NOT NULL, beer TEXT NOT NULL,
        ml INTEGER NOT NULL, price REAL NOT NULL, currency TEXT NOT NULL,
        condition TEXT NOT NULL, checked_in_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
      );
    `);
    if (
      !this.db
        .prepare('PRAGMA table_info(price_proposals)')
        .all()
        .some((column) => column.name === 'beer_type_id')
    )
      this.db.exec('ALTER TABLE price_proposals ADD COLUMN beer_type_id TEXT');
  }
  checkIn(catalogue: Catalogue, venueId: string, position: Position, now = Date.now()) {
    const venue = catalogue.venues.find((v) => v.id === venueId);
    if (!venue) throw Error('This place is currently unavailable.');
    validatePriceCheckIn(venue, position, now);
    // Bound anonymous intake and retained credentials, without storing GPS or IP addresses.
    this.db.prepare('DELETE FROM price_check_ins WHERE created_at < ?').run(now - 3600_000);
    const count = this.db
      .prepare('SELECT count(*) AS n FROM price_check_ins WHERE venue_id = ?')
      .get(venueId)!;
    if (Number(count.n) >= 30) throw Error('Too many check-ins for this bar. Try again later.');
    const token = randomBytes(32).toString('hex');
    const expiresAt = now + CHECK_IN_TTL;
    this.db
      .prepare(
        'INSERT INTO price_check_ins(token_hash, venue_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      )
      .run(hash(token), venueId, now, expiresAt);
    return { token, expiresAt };
  }
  propose(
    catalogue: Catalogue,
    venueId: string,
    token: string,
    input: PriceProposalInput,
    now = Date.now(),
  ) {
    const venue = catalogue.venues.find((v) => v.id === venueId);
    if (!venue) throw Error('This place is currently unavailable.');
    const value = validatePriceProposal(input);
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
      throw Error('Check in at the bar again to propose a price.');
    return this.db.transaction(() => {
      const checkIn = this.db
        .prepare('SELECT * FROM price_check_ins WHERE token_hash = ? AND venue_id = ?')
        .get(hash(token), venueId);
      if (!checkIn || Number(checkIn.expires_at) <= now)
        throw Error('Check in at the bar again to propose a price.');
      // Retry after a lost response returns the original receipt, never duplicates it.
      if (checkIn.proposal_id) {
        return { id: String(checkIn.proposal_id), status: 'pending' as const };
      }
      const beer = resolveProposalBeer(catalogue.beerTypes ?? [], value);
      const id = randomUUID();
      const currency = cityForVenue(
        venue,
        catalogue.cities ? Object.fromEntries(catalogue.cities.map((c) => [c.id, c])) : undefined,
      ).currency;
      this.db
        .prepare(
          'INSERT INTO price_proposals(id, venue_id, beer, ml, price, currency, condition, checked_in_at, created_at, beer_type_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          id,
          venueId,
          beer.beer,
          value.ml,
          value.price,
          currency,
          value.condition,
          Number(checkIn.created_at),
          now,
          beer.beerTypeId ?? null,
        );
      this.db
        .prepare('UPDATE price_check_ins SET proposal_id = ? WHERE token_hash = ?')
        .run(id, hash(token));
      return { id, status: 'pending' as const };
    });
  }
  /** Review queue, oldest first. Private to catalogue reviewers and publishers. */
  pending() {
    return this.db
      .prepare(
        "SELECT * FROM price_proposals WHERE status = 'pending' ORDER BY created_at LIMIT 500",
      )
      .all();
  }
  resolve(id: string, status: 'verified' | 'rejected') {
    return this.db.transaction(() => {
      if (
        !this.db
          .prepare("SELECT id FROM price_proposals WHERE id = ? AND status = 'pending'")
          .get(id)
      )
        return false;
      this.db.prepare('UPDATE price_proposals SET status = ? WHERE id = ?').run(status, id);
      return true;
    });
  }
  close() {
    this.db.close();
  }
}
