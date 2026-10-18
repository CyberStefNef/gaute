import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeCatalogueFiles } from '../server/catalogue-files';
import { bundledCatalogue, expansionVenues } from '../src/lib/catalogue';
import { cityForVenue } from '../src/lib/cities';
import type { Catalogue } from '../src/lib/domain';

test('an Oslo research snapshot writes a complete API export and a separate Oslo seed', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-catalogue-'));
  try {
    const original = bundledCatalogue.venues.find((venue) => cityForVenue(venue).id === 'oslo')!;
    const oslo = { ...original, name: 'Updated Oslo observation' };
    const source: Catalogue = {
      fetchedAt: '2026-10-01T00:00:00Z',
      source: 'Reviewed archive',
      venues: [oslo],
    };
    const assembled = writeCatalogueFiles(source, directory);
    const seed = JSON.parse(readFileSync(path.join(directory, 'oslo.json'), 'utf8')) as Catalogue;
    const api = JSON.parse(
      readFileSync(path.join(directory, 'catalogue.json'), 'utf8'),
    ) as Catalogue;
    assert.deepEqual(seed.venues, [oslo]);
    assert.deepEqual(api, assembled);
    assert.equal(api.venues.find((venue) => venue.id === oslo.id)?.name, oslo.name);
    assert.equal(
      api.venues.length,
      bundledCatalogue.venues.length,
      'The API export retains all independently researched city seed venues',
    );
    for (const venue of expansionVenues) {
      const rawOffers = api.venues
        .find((row) => row.id === venue.id)!
        .offers.map(({ beerTypeId: _, menuBeer, ...offer }) => ({
          ...offer,
          beer: menuBeer || offer.beer,
        }));
      assert.deepEqual(
        rawOffers,
        venue.offers,
        'Canonical names retain every original menu observation',
      );
    }
    assert.ok(Date.parse(api.fetchedAt) >= Date.parse(source.fetchedAt));
    assert.equal(source.venues.length, 1, 'Snapshot assembly must not mutate the research input');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('an older SQLite archive cannot erase reviewed Oslo prices or discoveries', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-reviewed-seed-'));
  try {
    const template = bundledCatalogue.venues.find((venue) => cityForVenue(venue).id === 'oslo')!;
    const reviewed = {
      ...template,
      id: 'reviewed-oslo',
      name: 'Reviewed bar',
      offers: [
        {
          id: 'menu-glass',
          beer: 'Pilsner',
          ml: 500,
          price: 69,
          condition: 'Regular price',
          sourceKind: 'menu' as const,
          source: 'https://bar.example/menu',
          checkedAt: '2026-10-16T10:00:00Z',
        },
      ],
    };
    const discovery = { ...template, id: 'independent-discovery', offers: [] };
    const baseline: Catalogue = {
      fetchedAt: '2026-10-16',
      source: 'Reviewed seed',
      venues: [reviewed, discovery],
    };
    writeCatalogueFiles(baseline, directory);
    const stale = {
      ...reviewed,
      name: 'Old archive name',
      offers: [
        {
          ...reviewed.offers[0],
          sourceKind: 'imported' as const,
          price: 30,
          checkedAt: '2025-01-01',
        },
      ],
    };
    writeCatalogueFiles({ ...baseline, venues: [stale] }, directory);
    const seed = JSON.parse(readFileSync(path.join(directory, 'oslo.json'), 'utf8')) as Catalogue;
    assert.deepEqual(seed.venues, [reviewed, discovery]);
    const fresh = {
      ...reviewed,
      offers: [{ ...reviewed.offers[0], price: 75, checkedAt: '2026-10-17T10:00:00Z' }],
    };
    writeCatalogueFiles({ ...baseline, venues: [fresh] }, directory);
    const updated = JSON.parse(
      readFileSync(path.join(directory, 'oslo.json'), 'utf8'),
    ) as Catalogue;
    assert.equal(updated.venues.find((venue) => venue.id === fresh.id)?.offers[0].price, 75);
    const closed = {
      ...fresh,
      offers: [],
      notices: [
        {
          text: 'Permanently closed',
          source: 'https://bar.example/closure',
          checkedAt: '2026-10-18T10:00:00Z',
        },
      ],
    };
    writeCatalogueFiles({ ...baseline, venues: [closed] }, directory);
    const closure = JSON.parse(
      readFileSync(path.join(directory, 'oslo.json'), 'utf8'),
    ) as Catalogue;
    assert.deepEqual(
      closure.venues.find((venue) => venue.id === fresh.id)?.offers,
      [],
      'A newer closure must still withhold the former prices',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a later opaque import cannot replace an explicitly dated public report', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-dated-report-'));
  try {
    const template = bundledCatalogue.venues.find((venue) => cityForVenue(venue).id === 'oslo')!;
    const reviewed = {
      ...template,
      id: 'dated-report-oslo',
      menuCheckedAt: undefined,
      offers: [
        {
          id: 'dated-guide',
          beer: 'Pils',
          ml: 500,
          price: 114,
          condition: 'Regular reported price',
          sourceKind: 'guide' as const,
          source: 'https://local.example/june-prices',
          checkedAt: '2026-06-20',
          sourceObservedAt: '2026-06-20',
          sourcePublishedAt: '2026-06-21',
        },
      ],
    };
    const source: Catalogue = {
      fetchedAt: '2026-10-18',
      source: 'Reviewed reports',
      venues: [reviewed],
    };
    writeCatalogueFiles(source, directory);
    const imported = {
      ...reviewed,
      offers: [
        {
          ...reviewed.offers[0],
          id: 'opaque-import',
          sourceKind: 'imported' as const,
          price: 98,
          checkedAt: '2026-10-19',
        },
      ],
    };
    writeCatalogueFiles({ ...source, venues: [imported] }, directory);
    let seed = JSON.parse(readFileSync(path.join(directory, 'oslo.json'), 'utf8')) as Catalogue;
    assert.deepEqual(
      seed.venues[0].offers,
      reviewed.offers,
      'An import date cannot turn an unsourced old price into stronger evidence',
    );
    const menu = {
      ...reviewed,
      menuCheckedAt: '2026-10-20',
      offers: [
        {
          id: 'operator-menu',
          beer: 'Pils',
          ml: 500,
          price: 119,
          condition: 'Regular menu price',
          sourceKind: 'menu' as const,
          source: 'https://pub.example/menu',
          checkedAt: '2026-10-20',
        },
      ],
    };
    writeCatalogueFiles({ ...source, venues: [menu] }, directory);
    seed = JSON.parse(readFileSync(path.join(directory, 'oslo.json'), 'utf8')) as Catalogue;
    assert.deepEqual(
      seed.venues[0].offers,
      menu.offers,
      'A subsequent official menu can still replace the report',
    );
    const laterGuide = {
      ...reviewed,
      offers: [
        {
          ...reviewed.offers[0],
          checkedAt: '2026-10-21',
          sourceObservedAt: '2026-10-21',
          sourcePublishedAt: '2026-10-21',
        },
      ],
    };
    writeCatalogueFiles({ ...source, venues: [laterGuide] }, directory);
    seed = JSON.parse(readFileSync(path.join(directory, 'oslo.json'), 'utf8')) as Catalogue;
    assert.deepEqual(
      seed.venues[0].offers,
      menu.offers,
      'A guide cannot erase an existing official menu, even with a later date',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a menu refresh preserves corrected locations while accepting independently newer location evidence', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-location-seed-'));
  try {
    const original = bundledCatalogue.venues.find((venue) => cityForVenue(venue).id === 'oslo')!;
    const reviewed = {
      ...original,
      id: 'location-reviewed-oslo',
      address: 'Majorstuveien 34, Oslo',
      latitude: 59.9275878,
      longitude: 10.7154927,
      locationCheckedAt: '2026-10-17T12:00:00Z',
      locationSource: 'https://www.openstreetmap.org/node/1986831772',
      locationPrecision: 'venue' as const,
      googleMapsUrl: 'https://www.google.com/maps?cid=123',
      googleMapsCheckedAt: '2026-10-17T12:00:00Z',
      googleMapsSource: 'https://pub.example/contact',
      offers: [
        {
          id: 'reviewed-glass',
          beer: 'Pils',
          price: 69,
          ml: 500,
          condition: 'Regular price',
          sourceKind: 'menu' as const,
          checkedAt: '2026-10-17',
          source: 'https://pub.example/menu',
        },
      ],
    };
    const catalogue = { fetchedAt: '2026-10-17', source: 'Reviewed', venues: [reviewed] };
    writeCatalogueFiles(catalogue, directory);
    const {
      locationCheckedAt: _,
      locationSource: __,
      googleMapsCheckedAt: ___,
      ...outdatedLocation
    } = reviewed;
    const freshMenu = {
      ...outdatedLocation,
      address: 'Outdated street 1',
      latitude: 59.9,
      longitude: 10.8,
      googleMapsUrl: undefined,
      offers: [{ ...reviewed.offers[0], price: 75, checkedAt: '2026-10-18' }],
    };
    writeCatalogueFiles({ ...catalogue, venues: [freshMenu] }, directory);
    const updated = JSON.parse(
      readFileSync(path.join(directory, 'oslo.json'), 'utf8'),
    ) as Catalogue;
    assert.equal(updated.venues[0].offers[0].price, 75);
    assert.equal(updated.venues[0].address, reviewed.address);
    assert.equal(updated.venues[0].latitude, reviewed.latitude);
    assert.equal(updated.venues[0].googleMapsUrl, reviewed.googleMapsUrl);
    const locationOnly = { ...reviewed, latitude: 59.9276, locationCheckedAt: '2026-10-19' };
    writeCatalogueFiles({ ...catalogue, venues: [locationOnly] }, directory);
    const relocated = JSON.parse(
      readFileSync(path.join(directory, 'oslo.json'), 'utf8'),
    ) as Catalogue;
    assert.equal(
      relocated.venues[0].offers[0].price,
      75,
      'A location review must not roll back a newer menu',
    );
    assert.equal(relocated.venues[0].latitude, locationOnly.latitude);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
