import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openPriceProposals } from '../server/hosted/sqlite-files';
import {
  CHECK_IN_TTL,
  PRICE_PROPOSAL_CONDITIONS,
  validatePriceCheckIn,
  validatePriceProposal,
} from '../src/lib/price-proposals';
import type { Catalogue, Venue } from '../src/lib/domain';

const venue: Venue = {
  id: 'oslo-test',
  name: 'Test',
  address: '',
  latitude: 59.91,
  longitude: 10.75,
  offers: [],
};
const catalogue: Catalogue = {
  fetchedAt: '2026-10-29',
  source: '',
  venues: [venue, { ...venue, id: 'oslo-other' }],
};
const now = Date.now();
const position = { latitude: 59.91, longitude: 10.75, accuracy: 10, timestamp: now };
const proposal = { ml: 500, price: 99.5, condition: '' as const };

test('price check-ins reject distant, imprecise, stale, future and malformed fixes', () => {
  validatePriceCheckIn(venue, position, now);
  for (const change of [
    { latitude: 59.92 },
    { accuracy: 76 },
    { accuracy: null },
    { approximate: true },
    { accuracy: -1 },
    { timestamp: now - 60_001 },
    { timestamp: now + 1001 },
    { timestamp: undefined },
    { latitude: NaN },
    { longitude: 181 },
  ])
    assert.throws(() => validatePriceCheckIn(venue, { ...position, ...change }, now));
  assert.throws(() => validatePriceCheckIn({ ...venue, latitude: null }, position, now));
  // Accuracy cannot expand the allowed radius.
  assert.throws(() =>
    validatePriceCheckIn(venue, { ...position, latitude: 59.911, accuracy: 75 }, now),
  );
});

test('proposal validation accepts only canonical IDs and preset conditions', () => {
  assert.deepEqual(validatePriceProposal({ ml: 500, price: 99.5 }), proposal);
  for (const preset of PRICE_PROPOSAL_CONDITIONS) {
    assert.deepEqual(
      validatePriceProposal({ ...proposal, beerTypeId: 'known', condition: preset.value }),
      { ...proposal, beerTypeId: 'known', condition: preset.value },
    );
  }
  for (const change of [
    { beer: 'Custom beer' },
    { beer: '' },
    { beer: 'Canonical pils' },
    { beerTypeId: '' },
    { beerTypeId: 42 },
    { beerTypeId: 'x'.repeat(201) },
    { ml: 0 },
    { ml: 400.5 },
    { ml: 3001 },
    { price: 0 },
    { price: Infinity },
    { price: 1.234 },
    { condition: 'Bring your own arbitrary text' },
    { condition: null },
  ])
    assert.throws(() => validatePriceProposal({ ...proposal, ...change }));
});

test('durable, venue-bound check-in receipts expire and retries cannot insert twice', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-proposals-'));
  let store = openPriceProposals(root);
  try {
    const checkIn = store.checkIn(catalogue, venue.id, position, now);
    assert.throws(() => store.propose(catalogue, 'oslo-other', checkIn.token, proposal, now));
    assert.throws(() => store.propose(catalogue, venue.id, 'bad', proposal, now));
    assert.throws(() =>
      store.propose(catalogue, venue.id, checkIn.token, { ...proposal, price: -1 }, now),
    );
    const unnamedProposal = { ml: 500, price: 99.5 };
    const receipt = store.propose(catalogue, venue.id, checkIn.token, unnamedProposal, now);
    assert.equal(receipt.status, 'pending');
    store.close();
    store = openPriceProposals(root);
    assert.deepEqual(
      store.propose(catalogue, venue.id, checkIn.token, unnamedProposal, now + 100),
      receipt,
    );
    assert.throws(() =>
      store.propose(catalogue, venue.id, checkIn.token, proposal, now + CHECK_IN_TTL),
    );
    const db = new DatabaseSync(path.join(root, 'price-proposals.sqlite'));
    const rows = db.prepare('SELECT * FROM price_proposals').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].currency, 'NOK');
    assert.equal(rows[0].price, 99.5);
    assert.equal(rows[0].status, 'pending');
    assert.equal(rows[0].beer, '');
    assert.equal(rows[0].condition, '');
    assert.ok(!JSON.stringify(rows).includes('latitude'));
    assert.equal(catalogue.venues[0].offers.length, 0);
    db.close();
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('anonymous check-in issuance is bounded per bar and recovers after an hour', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-proposals-'));
  const store = openPriceProposals(root);
  try {
    for (let i = 0; i < 30; i++) store.checkIn(catalogue, venue.id, position, now);
    assert.throws(() => store.checkIn(catalogue, venue.id, position, now), /Too many/);
    store.checkIn(catalogue, venue.id, { ...position, timestamp: now + 3600_001 }, now + 3600_001);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('review queue stores canonical IDs and preset conditions, rejects text, and upgrades existing queues', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-proposals-'));
  // An existing queue from the original price proposal release.
  const old = new DatabaseSync(path.join(root, 'price-proposals.sqlite'));
  old.exec(`CREATE TABLE price_proposals (
    id TEXT PRIMARY KEY, venue_id TEXT NOT NULL, beer TEXT NOT NULL,
    ml INTEGER NOT NULL, price REAL NOT NULL, currency TEXT NOT NULL,
    condition TEXT NOT NULL, checked_in_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
  )`);
  old.close();
  const store = openPriceProposals(root);
  const packet: Catalogue = {
    ...catalogue,
    beerTypes: [{ id: 'known', name: 'Canonical pils', aliases: ['Alternative spelling'] }],
  };
  try {
    const checkIn = store.checkIn(packet, venue.id, position, now);
    assert.throws(
      () =>
        store.propose(
          packet,
          venue.id,
          checkIn.token,
          { ml: 500, price: 99, beerTypeId: 'fake' },
          now,
        ),
      /Choose another/,
    );
    store.propose(
      packet,
      venue.id,
      checkIn.token,
      { ml: 500, price: 99, beerTypeId: 'known', condition: 'regular' },
      now,
    );
    const next = store.checkIn(packet, venue.id, position, now);
    const custom = { ml: 400, price: 80, beer: 'New seasonal beer' };
    assert.throws(
      () => store.propose(packet, venue.id, next.token, custom, now),
      /Choose a listed beer/,
    );
    store.propose(
      packet,
      venue.id,
      next.token,
      { ml: 400, price: 80, condition: 'happy-hour' },
      now,
    );
    const student = store.checkIn(packet, venue.id, position, now);
    store.propose(
      packet,
      venue.id,
      student.token,
      { ml: 330, price: 75, beerTypeId: 'known', condition: 'student' },
      now,
    );
    const db = new DatabaseSync(path.join(root, 'price-proposals.sqlite'));
    try {
      assert.deepEqual(
        db
          .prepare('SELECT beer, beer_type_id, condition FROM price_proposals ORDER BY ml DESC')
          .all()
          .map((row) => ({ ...row })),
        [
          { beer: 'Canonical pils', beer_type_id: 'known', condition: 'regular' },
          { beer: '', beer_type_id: null, condition: 'happy-hour' },
          { beer: 'Canonical pils', beer_type_id: 'known', condition: 'student' },
        ],
      );
    } finally {
      db.close();
    }
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('abandoned anonymous check-ins stay bounded across restart and concurrent callers until expired receipts are pruned', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-checkin-recovery-'));
  let store = openPriceProposals(root);
  let db: DatabaseSync | undefined;
  try {
    const abandoned = store.checkIn(catalogue, venue.id, position, now);
    store.close();
    store = openPriceProposals(root);
    assert.equal(
      store.propose(catalogue, venue.id, abandoned.token, proposal, now + 1).status,
      'pending',
    );
    for (let i = 1; i < 29; i++) store.checkIn(catalogue, venue.id, position, now);
    const results = await Promise.allSettled([
      Promise.resolve().then(() => store.checkIn(catalogue, venue.id, position, now)),
      Promise.resolve().then(() => store.checkIn(catalogue, venue.id, position, now)),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
    db = new DatabaseSync(path.join(root, 'price-proposals.sqlite'));
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM price_check_ins').get()!.n), 30);
    const later = now + 3600_001;
    store.checkIn(catalogue, venue.id, { ...position, timestamp: later }, later);
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM price_check_ins').get()!.n), 1);
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM price_proposals').get()!.n), 1);
    assert.throws(
      () => store.propose(catalogue, venue.id, abandoned.token, proposal, later),
      /Check in/,
    );
    assert.ok(
      !JSON.stringify(db.prepare('SELECT * FROM price_check_ins').all()).includes('latitude'),
    );
  } finally {
    db?.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
