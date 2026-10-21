import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validMunicipalAlcoholEvidence,
  type MunicipalAlcoholEvidence,
} from '../src/lib/municipal-alcohol-evidence';
import { bundledCatalogue } from '../src/lib/catalogue';
import { clientCatalogue } from '../src/lib/client-catalogue';

const grant: MunicipalAlcoholEvidence = {
  id: '2025/1406-18',
  source: 'https://einnsyn.no/saksmappe?id=case&jid=decision',
  evidenceKind: 'grant-decision',
  registeredName: 'About Contrasts',
  venueAddress: 'Tordenskiolds gate 12, Oslo',
  holderName: 'About Contrasts AS',
  holderOrganisationNumber: '933576345',
  municipalityCode: '0301',
  recordDate: '2025-05-12',
  checkedAt: '2026-10-21T14:00:00Z',
  validUntil: '2028-09-30',
  scope: 'venue',
  supportingSources: ['https://www.aboutcontrasts.com/'],
  notes: 'Published indoor grant; the expired terrace permission is separate.',
};

test('municipal grants and unpublished journal evidence survive download and offline restoration', () => {
  const { validUntil: _, ...journal } = grant;
  const evidence = [
    grant,
    { ...journal, id: '2026/24955', evidenceKind: 'decision-journal' as const },
  ];
  const original = {
    ...bundledCatalogue,
    venues: [{ ...bundledCatalogue.venues[0], municipalAlcoholEvidence: evidence }],
  };
  const restored = clientCatalogue(JSON.parse(JSON.stringify(clientCatalogue(original))));
  assert.deepEqual(restored.venues[0].municipalAlcoholEvidence, evidence);
});

test('municipal evidence rejects forged sources, unsupported grant claims and invalid dates', () => {
  for (const evidence of [
    null,
    {},
    [grant, grant],
    [{ ...grant, source: 'https://einnsyn.no.evil.example/saksmappe?id=a&jid=b' }],
    [{ ...grant, source: 'https://einnsyn.no/saksmappe?id=only-a-case' }],
    [{ ...grant, source: 'https://einnsyn.no@evil.example/saksmappe?id=a&jid=b' }],
    [{ ...grant, evidenceKind: 'decision-journal' }],
    [{ ...grant, evidenceKind: 'grant-decision', validUntil: undefined }],
    [{ ...grant, evidenceKind: 'assumed-licensed' }],
    [{ ...grant, validUntil: '2028-02-30' }],
    [{ ...grant, validUntil: '2020-01-01' }],
    [{ ...grant, recordDate: '2027-01-01' }],
    [{ ...grant, holderOrganisationNumber: 'not-an-org-number' }],
    [{ ...grant, supportingSources: ['javascript:alert(1)'] }],
  ]) {
    assert.equal(validMunicipalAlcoholEvidence(evidence), false);
    assert.throws(
      () =>
        clientCatalogue({
          ...bundledCatalogue,
          venues: [{ ...bundledCatalogue.venues[0], municipalAlcoholEvidence: evidence as never }],
        }),
      /Invalid catalogue venue/,
    );
  }
  assert.equal(validMunicipalAlcoholEvidence(undefined), true);
});

test('Norwegian catalogue preserves licensing strength, component scope and seasonal access', () => {
  const venues = new Map(bundledCatalogue.venues.map((venue) => [venue.id, venue]));
  const norwegian = bundledCatalogue.venues.filter(
    (venue) => venue.city === 'oslo' || venue.city === 'alesund',
  );
  assert.ok(norwegian.length > 0);
  for (const venue of norwegian) {
    assert.equal(validMunicipalAlcoholEvidence(venue.municipalAlcoholEvidence), true, venue.id);
    assert.ok(
      venue.alcoholLicences?.some((record) => record.registerStatus === 'current') ||
        venue.municipalAlcoholEvidence?.length,
      venue.id,
    );
    if (venue.alcoholLicences?.some((record) => record.scope === 'component')) {
      assert.equal(venue.offers.length, 0, venue.id);
      assert.ok(
        venue.alcoholLicences.every((record) => record.scope === 'component'),
        venue.id,
      );
    }
  }
  const municipal = norwegian.flatMap((venue) => venue.municipalAlcoholEvidence || []);
  const grants = municipal.filter((record) => record.evidenceKind === 'grant-decision');
  assert.ok(grants.length > 0);
  assert.ok(grants.every((record) => record.validUntil));
  const unpublished = municipal.filter((record) => record.evidenceKind === 'decision-journal');
  assert.ok(unpublished.length > 0);
  assert.ok(unpublished.every((record) => record.validUntil === undefined));
  const seasonal = venues.get('1387');
  assert.equal(seasonal?.availability?.status, 'temporarily-closed');
  assert.match(seasonal?.municipalAlcoholEvidence?.[0].notes || '', /1 April–30 September/);
  assert.equal(venues.get('700')?.access?.type, 'event-admission');
});
