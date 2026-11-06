import assert from 'node:assert/strict';
import test from 'node:test';
import { offerTermsLabel } from '../src/lib/offer-terms';

const t = (text: string, values: Record<string, string> = {}) =>
  text.replace(/%\{(\w+)\}/g, (_, key: string) => values[key]);
const label = (condition: string, locale = 'en') => offerTermsLabel(condition, t, locale);

test('ordinary prices and research notes show nothing', () => {
  for (const condition of [
    'Prisen er alltid gyldig',
    'Regular menu price · Published bar price example:0.5L124kr. No special day or time restriction displayed.',
    'Regular operator menu price; Published operator menu; availability can change. Menu publication day unknown; inspection recorded in checkedAt.',
    'Historical reviewer price from 2016; current price unconfirmed',
  ])
    assert.equal(label(condition), '', condition);
});

test('serving format is named only when the note states it', () => {
  assert.equal(label('Ordinær menypris · Fatøl · Spis her'), 'Draught');
  assert.equal(label('Ordinær menypris · Flaskeøl · Spis her'), 'Bottle');
  assert.equal(label('Regular price · Bottle/can'), 'Bottle or can');
  assert.equal(label('Regular menu price · Can · Served on premises'), 'Can');
  assert.equal(
    label('Takeaway50cl can filled from tap; not dine-in tariff.'),
    'Takeaway',
    'takeaway wins over the container it comes in',
  );
  assert.equal(
    label('Regular menu price · On-premise serving; draught format not explicitly labelled'),
    '',
  );
});

test('time windows read as short translated phrases in the chosen language', () => {
  assert.equal(label('Gyldig før kl 21:00, Alle dager'), 'Until 21:00');
  assert.equal(label('fra kl 20:00'), 'From 20:00');
  assert.equal(label('fredag , lørdag kl.15:00–18:00'), 'Fri, Sat · 15:00–18:00');
  assert.equal(label('Happy hour Mon-Fri until 18:00'), 'Happy hour · Weekdays · Until 18:00');
  assert.equal(label('Saturday–Sunday from 12:00'), 'Weekends · From 12:00');
  assert.equal(
    label(
      'mandag , tirsdag , onsdag , torsdag , fredag , lørdag , søndag kl.11:00–20:59 · Spis her',
    ),
    '11:00–20:59',
    'naming all seven days adds nothing',
  );
  assert.equal(label('fredag , lørdag kl.15:00–18:00', 'nb'), 'fre., lør. · 15:00–18:00');
  assert.equal(label('Gyldig hele åpningstiden, tirsdag'), 'Tue only');
  assert.equal(label('Tirsdag–fredag kl.17:00–22:00 · Kveldsmeny'), 'Tue–Fri · 17:00–22:00');
  assert.equal(
    label('mandag , tirsdag , onsdag , torsdag , søndag kl.21:00–23:59'),
    'Mon–Thu, Sun · 21:00–23:59',
  );
});

test('unclear schedules say so instead of exposing the note', () => {
  assert.equal(
    label('After Work: Måndag–Torsdag 16:00–18:00; Fredag 15:00–18:00; draught'),
    'Draught · Limited hours',
  );
  assert.equal(label('NightPay+ membership price; until 23:00'), 'Membership price · Until 23:00');
  assert.equal(
    label('Customer review; marked as a non-happy-hour price by reviewer'),
    '',
    'a negated happy hour is not a happy hour',
  );
});
