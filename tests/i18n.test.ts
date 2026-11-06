import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTranslator,
  languageForCountry,
  languagePreference,
  resolveLanguage,
} from '../src/lib/i18n';
import messages from '../src/locales/messages.json';

test('country default uses Norway only, with English for other or unavailable regions', () => {
  assert.equal(languageForCountry('NO'), 'nb');
  assert.equal(languageForCountry('no'), 'nb');
  for (const country of ['SE', 'DK', 'GB', 'US', '', null, undefined]) {
    assert.equal(languageForCountry(country), 'en');
  }
});

test('a saved language choice takes priority over country and invalid preferences follow country', () => {
  assert.equal(resolveLanguage('en', 'NO'), 'en');
  assert.equal(resolveLanguage('nb', 'SE'), 'nb');
  assert.equal(resolveLanguage('system', 'NO'), 'nb');
  assert.equal(resolveLanguage('system', 'SE'), 'en');
  for (const value of [null, {}, 'nn', 'no', 'nb-NO', 123]) {
    assert.equal(languagePreference(value), 'system');
  }
  assert.equal(languagePreference('nb'), 'nb');
  assert.equal(languagePreference('en'), 'en');
});

test('fixed translations interpolate names and preserve unknown content', () => {
  const { t } = createTranslator('nb');
  assert.equal(t('Settings'), 'Innstillinger');
  assert.equal(t('Update ready.'), 'Oppdateringen er klar.');
  assert.equal(
    t('Meet at %{v0}', { v0: 'Grünerløkka Brygghus' }),
    'Møt opp på Grünerløkka Brygghus',
  );
  assert.equal(t('Name from a friend'), 'Name from a friend');
  assert.equal(t(''), '');
  assert.equal(t('toString'), 'toString');
  assert.equal(createTranslator('en').t('Settings'), 'Settings');
});

test('counts use full translated sentences and correct English singulars', () => {
  const english = createTranslator('en'),
    norwegian = createTranslator('nb');
  assert.equal(english.t('beerCount', { count: 1 }), '1 beer');
  assert.equal(english.t('beerCount', { count: 2 }), '2 beers');
  assert.equal(norwegian.t('beerCount', { count: 0 }), '0 øl');
  assert.equal(norwegian.t('beerCount', { count: 1 }), '1 øl');
  assert.equal(norwegian.t('revealRatingCount', { count: 1 }), 'Vis 1 vurdering');
  assert.equal(norwegian.t('revealRatingCount', { count: 2 }), 'Vis 2 vurderinger');
});

test('number formatting follows the selected language without changing currency', () => {
  assert.equal(createTranslator('nb').number(79.5), '79,5');
  assert.equal(createTranslator('en').number(79.5), '79.5');
});

test('shared errors retain the saved-on-device notice in the chosen language', () => {
  const source = 'Queue not found · changes remain saved on this device';
  assert.equal(createTranslator('en').t(source), source);
  assert.equal(
    createTranslator('nb').t(source),
    'Fant ikke køen · endringene er fortsatt lagret på denne enheten',
  );
});

test('the shared catalogue has matching English and Bokmål interpolation variables', () => {
  const placeholders = (value: string) =>
    [...value.matchAll(/%\{([^}]+)\}/g)].map((match) => match[1]).sort();
  for (const [key, translation] of Object.entries(messages)) {
    if (typeof translation === 'string') {
      assert.ok(translation, key);
      assert.deepEqual(placeholders(key), placeholders(translation), key);
    } else {
      for (const form of ['one', 'other'] as const) {
        const target: string = translation.nb[form];
        assert.ok(target, `${key}.${form}`);
        assert.deepEqual(
          placeholders(translation.en[form]),
          placeholders(target),
          `${key}.${form}`,
        );
      }
    }
  }
});

test('copy without a catalogue entry still fills its values', () => {
  assert.equal(createTranslator('en').t('Uncatalogued: %{count}', { count: 0 }), 'Uncatalogued: 0');
});
