import assert from 'node:assert/strict';
import test from 'node:test';
import { bundledCatalogue } from '../src/lib/catalogue';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { CITIES, cityAtPosition, cityForVenue, withinCity } from '../src/lib/cities';
import { localPlaces, CITY_PLACES } from '../src/lib/routes';
import { cityAggregates } from '../src/lib/map-startup';
import { searchVenues } from '../src/lib/venue-search';
import { validSwedishAlcoholLicences } from '../src/lib/swedish-alcohol-licences';
import { cheapest, eligible, type Venue } from '../src/lib/domain';

test('Lund and Malmö retain their municipality, currency, references and routes after download', () => {
  const restored = clientCatalogue(JSON.parse(JSON.stringify(bundledCatalogue)));
  for (const city of ['lund', 'malmo'] as const) {
    assert.equal(CITIES[city].currency, 'SEK');
    assert.equal(CITIES[city].timeZone, 'Europe/Stockholm');
    assert.equal(cityAtPosition(CITIES[city].center)?.id, city);
    const venues = restored.venues.filter((venue) => cityForVenue(venue).id === city);
    assert.ok(venues.length > 100, city);
    for (const venue of venues) {
      assert.equal(validSwedishAlcoholLicences(venue.swedishAlcoholLicences), true, venue.id);
      assert.ok(venue.swedishAlcoholLicences?.length, venue.id);
      for (const ref of venue.swedishAlcoholLicences!) {
        assert.equal(ref.municipalityCode, city === 'lund' ? '1281' : '1280');
        assert.ok(ref.source.endsWith('/Restaurants/Show/' + ref.id));
        assert.match(ref.permittedDrinks || '', /Starköl/);
        assert.equal(ref.registerUpdatedAt, undefined, 'No invented modification timestamp');
        assert.equal(ref.permitType, 'unspecified', 'A current register row is not a full grant');
        if (ref.audience === 'closed-society') assert.ok(venue.access, venue.id);
      }
      if (venue.latitude !== null && venue.longitude !== null) {
        assert.ok(
          withinCity({ latitude: venue.latitude, longitude: venue.longitude }, city),
          venue.id,
        );
        assert.ok(venue.locationSource && venue.locationPrecision, venue.id);
      } else assert.ok(venue.discoveryUrl && venue.reviewNotes, venue.id);
      assert.ok(venue.offers.every((offer) => offer.currency === 'SEK'));
    }
    assert.ok(localPlaces(CITIES[city].name, restored.venues, 'oslo').length);
    assert.equal(CITY_PLACES[city][0].id, city + '-central');
  }
  const date = new Date('2026-10-21T18:00:00Z');
  for (const query of ['Malmö', 'Malmo', 'Malmoe']) {
    assert.ok(
      searchVenues(restored.venues, { query, date }).every((row) => row.venue.city === 'malmo'),
    );
  }
});

test('overlapping Skåne bounds preserve venue ownership and choose the nearby city for GPS', () => {
  const overlap = { latitude: 55.6, longitude: 13.12 };
  assert.equal(withinCity(overlap, 'lund'), true);
  assert.equal(withinCity(overlap, 'malmo'), true);
  assert.equal(cityAtPosition(overlap)?.id, 'malmo');
  const venue = (city: 'lund' | 'malmo'): Venue => ({
    id: city + '-overlap',
    city,
    name: city,
    address: 'Test',
    ...overlap,
    offers: [],
  });
  assert.deepEqual(cityAggregates([venue('lund'), venue('malmo')]), [
    { city: 'lund', count: 1 },
    { city: 'malmo', count: 1 },
  ]);
  assert.deepEqual(cityAggregates([{ ...venue('lund'), latitude: 40, longitude: 10 }]), []);
});

test('municipal record links cannot be forged or moved between cities', () => {
  const venue = bundledCatalogue.venues.find((venue) => venue.city === 'lund')!;
  const ref = venue.swedishAlcoholLicences![0];
  for (const changed of [
    { ...ref, id: '999999999' },
    { ...ref, municipalityCode: '1280' },
    { ...ref, source: ref.source.replace('servering.lund.se', 'servering.lund.se.evil.example') },
  ])
    assert.equal(validSwedishAlcoholLicences([changed]), false);
  assert.throws(
    () => clientCatalogue({ ...bundledCatalogue, venues: [{ ...venue, city: 'malmo' }] }),
    /Invalid catalogue venue/,
  );
});

test('new venue prices keep branch differences and unsized evidence without transferring tariffs', () => {
  const lund = bundledCatalogue.venues.find((venue) => venue.id === 'lund-permit-12811440')!;
  const malmo = bundledCatalogue.venues.find((venue) => venue.id === 'malmo-permit-12800280')!;
  const peroni = (venue: Venue) => venue.offers.find((offer) => /Peroni/.test(offer.beer))!;
  assert.equal(peroni(lund).price, 77);
  assert.equal(peroni(malmo).price, 79);
  assert.equal(peroni(lund).ml, 330);
  const staket = bundledCatalogue.venues.find((venue) => venue.id === 'lund-permit-12811392')!;
  assert.ok(staket.unsizedPrices?.some((price) => /Peroni/.test(price.beer)));
  assert.equal(
    staket.offers.some((offer) => /Peroni/.test(offer.beer)),
    false,
  );
  const smaland = bundledCatalogue.venues.find((venue) => venue.name === 'Smålands Nation')!;
  assert.equal(smaland.access?.type, 'event-admission');
  const lundsNation = bundledCatalogue.venues.find((venue) => venue.name === 'Lunds Nation')!;
  assert.equal(lundsNation.access?.type, 'members-and-guests');
  assert.equal(
    bundledCatalogue.venues.some((venue) => venue.city === 'malmo' && venue.name === 'Kockeriet'),
    false,
  );
});

test('reviewed prices survive downloads without turning uncertain service into a public regular tariff', () => {
  const restored = clientCatalogue(JSON.parse(JSON.stringify(bundledCatalogue)));
  const at = (id: string) => restored.venues.find((venue) => venue.id === id)!;
  const weekday = new Date('2026-10-21T15:30:00Z');
  const weekend = new Date('2026-10-24T15:30:00Z');
  for (const id of ['lund-permit-12810510', 'malmo-permit-12801610']) {
    const offer = cheapest(at(id), weekday, true);
    assert.ok(offer, id);
    assert.equal(offer.sourceKind, 'menu');
    assert.equal(offer.currency, 'SEK');
  }
  const unknownDays = at('malmo-permit-12808240').offers.filter((offer) =>
    /service days are not published/i.test(offer.condition),
  );
  assert.ok(unknownDays.length, 'An after-work amount without service days stays qualified');
  const hotelOnly = at('malmo-permit-12804390').offers.filter((offer) =>
    /Nilssons/.test(offer.condition),
  );
  assert.ok(hotelOnly.length, 'Hotel restaurant quotes retain their component restriction');
  for (const offer of [...unknownDays, ...hotelOnly]) {
    assert.equal(eligible(offer, weekday), false, offer.condition);
    assert.equal(eligible(offer, weekend), false, offer.condition);
  }
});

test('deeper menu evidence preserves sizes, service days and relocated premises', () => {
  const restored = clientCatalogue(JSON.parse(JSON.stringify(bundledCatalogue)));
  const at = (id: string) => restored.venues.find((venue) => venue.id === id)!;
  const johnScotts = at('lund-permit-12811150');
  assert.equal(
    johnScotts.offers.length,
    0,
    'A guide size cannot fill a newer unsized operator quote',
  );
  assert.ok(johnScotts.unsizedPrices?.some((price) => price.price === 59));
  const segevang = at('malmo-permit-32002821');
  const mondayMenu = segevang.offers.find((offer) => /Monday/.test(offer.condition))!;
  const thursdayMenu = segevang.offers.find((offer) => /Thursday/.test(offer.condition))!;
  const wednesday = new Date('2026-10-21T17:30:00Z');
  const friday = new Date('2026-10-23T17:30:00Z');
  const sunday = new Date('2026-10-25T17:30:00Z');
  assert.equal(eligible(mondayMenu, wednesday), true);
  assert.equal(eligible(mondayMenu, friday), false);
  assert.equal(eligible(thursdayMenu, wednesday), false);
  assert.equal(eligible(thursdayMenu, friday), true);
  assert.equal(eligible(thursdayMenu, sunday), false);
  for (const id of ['malmo-permit-12800330', 'malmo-permit-12800580', 'malmo-permit-12802860'])
    for (const offer of at(id).offers) {
      assert.equal(eligible(offer, wednesday), false, offer.condition);
      assert.equal(eligible(offer, sunday), false, offer.condition);
    }
  assert.equal(at('malmo-permit-12807690'), undefined, 'Old MARVIN premises have closed');
  assert.match(at('malmo-permit-12807750').address, /Erik Dahlbergsgatan 7/);
  const inkonst = at('malmo-permit-12806140');
  assert.equal(inkonst.access?.type, 'event-admission');
  assert.equal(cheapest(inkonst, wednesday, true), undefined);
  assert.equal(at('malmo-permit-12805410').availability?.status, 'temporarily-closed');
});
