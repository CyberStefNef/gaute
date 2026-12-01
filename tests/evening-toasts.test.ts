import test from 'node:test';
import assert from 'node:assert/strict';
import messages from '../src/locales/messages.json';
import { TOASTS, randomToast, toastLine, toastsFor } from '../src/lib/toasts';
import { eveningShareText } from '../src/lib/evening-share';
import { CARD_LINES_WITH_TOAST, shareCard } from '../src/lib/share-card';
import { toastLines } from '../src/lib/share-card-image.web';

const nb = messages as Record<string, unknown>;

test('every language has a plain and a fun toast, each explained in Norwegian', () => {
  assert.equal(new Set(TOASTS.map((toast) => toast.id)).size, TOASTS.length);
  const languages = new Set(TOASTS.map((toast) => toast.language));
  assert.deepEqual([...languages].sort(), [
    'English',
    'Finnish',
    'German',
    'Norwegian',
    'Spanish',
    'Swedish',
  ]);
  for (const language of languages) {
    assert.ok(TOASTS.filter((toast) => toast.language === language).length >= 2, language);
    assert.equal(typeof nb[language], 'string', `${language} needs NB`);
  }
  for (const toast of TOASTS) assert.equal(typeof nb[toast.meaning], 'string', toast.meaning);
});

test('the app language’s own toasts come first, and Surprise me can pick any', () => {
  assert.equal(toastsFor('nb')[0].language, 'Norwegian');
  assert.equal(toastsFor('en')[0].language, 'English');
  assert.equal(toastsFor('nb').length, TOASTS.length);
  assert.equal(randomToast(() => 0).id, TOASTS[0].id);
  assert.equal(randomToast(() => 0.999999).id, TOASTS.at(-1)!.id);
  for (const current of TOASTS)
    for (const roll of [0, 0.5, 0.999999])
      assert.notEqual(randomToast(() => roll, current).id, current.id, 'Surprise me changes it');
});

test('a toast signs off the shared text and image', () => {
  const prost = TOASTS.find((toast) => toast.id === 'de-prost')!;
  assert.equal(toastLine(prost), 'Prost! 🇩🇪');
  assert.equal(eveningShareText('Summary', ['Tilt']), 'Summary\n1. Tilt');
  assert.equal(eveningShareText('Summary', ['Tilt'], 'Prost! 🇩🇪'), 'Summary\n1. Tilt\n\nProst! 🇩🇪');

  const base = { heading: 'H', date: 'D', connected: true, stats: [], footer: 'gaute.beer' };
  const lines = ['1', '2', '3', '4', '5', '6'];
  assert.equal(shareCard({ ...base, lines }).more, 0);
  const toasted = shareCard({ ...base, lines, toast: 'Prost! 🇩🇪' });
  assert.equal(toasted.toast, 'Prost! 🇩🇪');
  assert.equal(toasted.lines.length, CARD_LINES_WITH_TOAST - 1, 'a toast takes two lines’ room');
  assert.equal(toasted.more, 3);

  // About 9 px per character at 18 px bold: the long Spanish toast needs two lines.
  const measure = { measureText: (text: string) => ({ width: text.length * 9 }) as TextMetrics };
  const spanish = TOASTS.find((toast) => toast.id === 'es-arriba')!;
  const wrapped = toastLines(measure, toastLine(spanish), 230);
  assert.equal(wrapped.length, 2);
  assert.ok(wrapped.every((line) => line.length * 9 <= 230));
});
