import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesSearch, searchVenues } from '../src/lib/venue-search';
import type { Offer, Venue } from '../src/lib/domain';
const date = new Date('2026-10-16T18:00:00Z');
const offer = (id: string, beer: string, price: number, overrides: Partial<Offer> = {}): Offer =>
  ({ id, beer, price, ml: 500, checkedAt: '2026-10-16', condition: 'Regular menu price', sourceKind: 'menu', ...overrides });
const venue = (id: string, offers: Offer[], overrides: Partial<Venue> = {}): Venue =>
  ({ id, name: id, address: 'Oslo', latitude: 59.91, longitude: 10.75, offers, ...overrides });
test('search finds non-cheapest beers and chooses the cheapest eligible matching offer', () => {
  const v = venue('Bar', [offer('lager', 'Lager', 50), offer('ipa', 'Founders IPA', 90), offer('ipa2', 'IPA', 80)]);
  assert.equal(searchVenues([v], { query: ' ipa ', date })[0]?.offer?.id, 'ipa2');
  assert.equal(searchVenues([v], { query: 'bar', date })[0]?.offer?.id, 'lager');
  assert.equal(searchVenues([v], { query: 'bar ipa', date })[0]?.offer?.id, 'ipa2');
});
test('search respects authority, time, serving size and price filters', () => {
  const v = venue('Bar', [offer('old', 'Old IPA', 40, {sourceKind:'guide'}), offer('timed', 'IPA', 45, {condition:'Gyldig tirsdag hele åpningstiden'}), offer('small', 'IPA', 40, {ml:400}), offer('regular', 'IPA', 90)]);
  assert.equal(searchVenues([v], { query: 'old', date }).length, 0);
  assert.equal(searchVenues([v], { query: 'ipa', date, exact:true })[0]?.offer?.id, 'regular');
  assert.equal(searchVenues([v], { query: 'ipa', date, max:45 }).length, 0);
});
test('named venues remain discoverable without inventing a matching price', () => {
  assert.equal(searchVenues([venue('Unpriced', [])], {query:'Unpriced',date})[0]?.offer, undefined);
  assert.equal(searchVenues([venue('Expensive', [offer('a','Lager',180)])], {query:'Expensive',date,max:100})[0]?.offer, undefined);
  assert.equal(searchVenues([venue('Unpriced', [])], {query:'',date}).length, 0);
});
test('search tolerates accents, punctuation, extra spaces and word order', () => {
  assert.equal(matchesSearch('Bjørn’s Café Grünerløkka', '  cafe bjorns '), true);
  assert.equal(matchesSearch('Ægir', 'aegir'), true);
});
test('nearby sorting prioritizes distance and puts missing coordinates last', () => {
  const venues = [venue('Cheap', [offer('a','Lager',40)], {latitude:59.95}), venue('Near', [offer('b','Lager',80)]), venue('Unknown', [offer('c','Lager',30)], {latitude:null})];
  assert.deepEqual(searchVenues(venues, {query:'',date,position:{latitude:59.91,longitude:10.75},sort:'nearby'}).map(r=>r.venue.id), ['Near','Cheap','Unknown']);
});
