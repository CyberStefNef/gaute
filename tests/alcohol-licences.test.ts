import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validAlcoholLicences, type AlcoholLicenceReference } from '../src/lib/alcohol-licences';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { bundledCatalogue } from '../src/lib/catalogue';

const reference: AlcoholLicenceReference = {
  id: '40525',
  source: 'https://tbr.helsedirektoratet.no/tillatelse/40525',
  registeredName: '[VIN] Bjørvika',
  registeredAddress: 'Operagata 11, 0194 OSLO',
  municipalityCode: '0301',
  checkedAt: '2026-10-21T10:58:00Z',
  validFrom: '2024-11-21',
  validUntil: '2028-09-30',
  alcoholGroups: [1, 2, 3],
  matchBasis: 'name-and-address',
  registerStatus: 'current',
};

test('licence references survive catalogue downloads and offline restoration as separate evidence', () => {
  const venue = {
    ...bundledCatalogue.venues[0],
    alcoholLicences: [
      reference,
      {
        ...reference,
        id: '43836',
        source: 'https://tbr.helsedirektoratet.no/tillatelse/43836',
        registerStatus: 'historical' as const,
        validUntil: '2026-10-09',
        scope: 'premises' as const,
        supportingSources: ['https://example.com/operator'],
        notes: 'Historical premises reference; current permission is not inferred.',
      },
    ],
  };
  const input = { ...bundledCatalogue, venues: [venue] };
  const downloaded = clientCatalogue(input);
  const restored = clientCatalogue(JSON.parse(JSON.stringify(downloaded)));
  assert.deepEqual(restored.venues[0].alcoholLicences, venue.alcoholLicences);
  const withoutLicences = clientCatalogue({
    ...input,
    venues: [{ ...venue, alcoholLicences: undefined }],
  });
  const { alcoholLicences: _, ...facts } = restored.venues[0];
  assert.deepEqual(facts, JSON.parse(JSON.stringify(withoutLicences.venues[0])));
});

test('catalogues reject forged licence links, duplicate identities and impossible licence dates', () => {
  for (const invalid of [
    null,
    {},
    [{ ...reference, source: 'https://tbr.helsedirektoratet.no.evil.example/tillatelse/40525' }],
    [{ ...reference, source: 'https://tbr.helsedirektoratet.no/tillatelse/99999' }],
    [reference, reference],
    [{ ...reference, validUntil: '2027-02-30' }],
    [{ ...reference, validUntil: '2020-01-01' }],
    [{ ...reference, alcoholGroups: [4] }],
    [{ ...reference, matchBasis: 'address-only' }],
    [{ ...reference, registerStatus: 'licensed' }],
    [{ ...reference, scope: 'whole-chain' }],
    [{ ...reference, supportingSources: ['javascript:alert(1)'] }],
  ]) {
    assert.equal(validAlcoholLicences(invalid), false);
    assert.throws(
      () =>
        clientCatalogue({
          ...bundledCatalogue,
          venues: [{ ...bundledCatalogue.venues[0], alcoholLicences: invalid as never }],
        }),
      /Invalid catalogue venue/,
    );
  }
  assert.equal(validAlcoholLicences(undefined), true);
});

test('Norwegian catalogue references have valid periods and stay out of other countries', () => {
  let references = 0;
  for (const venue of bundledCatalogue.venues) {
    assert.equal(validAlcoholLicences(venue.alcoholLicences), true, venue.id);
    if (venue.alcoholLicences?.length) {
      assert.ok(venue.city === 'oslo' || venue.city === 'alesund', venue.id);
    }
    for (const licence of venue.alcoholLicences || []) {
      references++;
      const reviewDate = licence.checkedAt.slice(0, 10);
      if (licence.registerStatus === 'historical') {
        assert.equal(licence.matchBasis, 'reviewed', venue.id);
        assert.ok(licence.validUntil && licence.validUntil < reviewDate, venue.id);
      } else {
        assert.ok(!licence.validFrom || licence.validFrom <= reviewDate, venue.id);
        assert.ok(!licence.validUntil || licence.validUntil >= reviewDate, venue.id);
      }
    }
  }
  assert.ok(references > 0);
});

test('assembled catalogue preserves venue membership and national licence references', () => {
  const exported = JSON.parse(
    readFileSync(new URL('../src/data/catalogue.json', import.meta.url), 'utf8'),
  ) as { venues: { id: string; alcoholLicences?: AlcoholLicenceReference[] }[] };
  const generated = new Map(exported.venues.map((venue) => [venue.id, venue]));
  assert.equal(generated.size, exported.venues.length);
  assert.equal(generated.size, bundledCatalogue.venues.length);
  for (const venue of bundledCatalogue.venues) {
    assert.ok(generated.has(venue.id), venue.id);
    assert.deepEqual(generated.get(venue.id)?.alcoholLicences, venue.alcoholLicences, venue.id);
  }
});
