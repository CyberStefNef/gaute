import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  loadRegistry,
  candidateFingerprint,
  checkObservation,
  registerCapture,
  buildGallery,
  inside,
  pngInfo,
} from '../scripts/visual-review-lib.mjs';
import { galleryHtml } from '../scripts/visual-review-template.mjs';
import { reviewImageSize } from '../scripts/visual-review-image.mjs';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9S8AAAAASUVORK5CYII=',
  'base64',
);
function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-visual-review-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'validation/visual-review'), { recursive: true });
  mkdirSync(path.join(root, 'src'));
  const scenario = {
    id: 'TON-01',
    section: 'Tonight',
    screen: 'Tonight',
    state: 'Empty',
    route: '/tonight',
    expect: ['New plan'],
    avoid: ['Manage group'],
    setup: 'Use an empty synthetic profile.',
  };
  writeFileSync(
    path.join(root, 'validation/visual-review/scenarios.json'),
    JSON.stringify({ version: 1, title: 'Review', scenarios: [scenario] }),
  );
  writeFileSync(path.join(root, 'src/screen.tsx'), 'one');
  writeFileSync(path.join(root, 'capture.png'), png);
  return { root, scenario };
}
test('registry covers every current screen route and excludes the removed memories feature', () => {
  const data = loadRegistry(process.cwd());
  assert.ok(data.scenarios.length >= 100);
  const routes = new Set(data.scenarios.map((s: any) => s.route));
  for (const route of [
    '/explore',
    '/prices',
    '/tonight',
    '/friends',
    '/group',
    '/venue/[id]',
    '/event/[id]',
    '/account',
    '/settings',
    '/identity-settings',
    '/identity-transfer',
    '/identity-merge',
    '/my-data',
    '/calendar',
    '/scan',
    '/join',
    '/invite',
    '/filters',
    '/route',
    '/queue-map',
    '/friend-places',
    '/manage-friends',
    '/social-map',
    '/social-history',
    '/social-inbox',
    '/friend-invite',
    '/event-invite',
    '/social-notifications',
    '/notifications',
    '/group-safety',
    '/social-safety',
    '/community',
    '/ask-friends',
    '/games',
    '/game',
    '/play',
  ])
    assert.ok(routes.has(route), route);
  assert.ok(![...routes].some((r: any) => /recap|memories/.test(r)));
});
test('a capture is current only for the exact candidate, then changes become visible as stale', (t) => {
  const { root, scenario } = fixture(t);
  const source = candidateFingerprint(root);
  registerCapture(root, scenario, 'capture.png', {
    platform: 'android',
    locale: 'en',
    theme: 'dark',
    sourceFingerprint: source,
  });
  assert.equal(buildGallery(root).counts.current, 1);
  writeFileSync(path.join(root, 'src/screen.tsx'), 'changed layout');
  const next = buildGallery(root);
  assert.equal(next.counts.current, 0);
  assert.equal(next.counts.stale, 1);
  assert.ok(next.html.includes('Needs refresh'));
});
test('tampered images fail closed instead of silently keeping an approved screenshot identity', (t) => {
  const { root, scenario } = fixture(t);
  const record = registerCapture(root, scenario, 'capture.png', {
    platform: 'android',
    locale: 'en',
    theme: 'dark',
    sourceFingerprint: candidateFingerprint(root),
  });
  const changed = Buffer.from(png);
  changed[changed.length - 1] ^= 1;
  writeFileSync(path.join(root, record.image), changed);
  assert.throws(() => buildGallery(root), /changed after capture/);
});
test('private paths, symlinks outside the checkout and capability screens cannot be published', (t) => {
  const { root, scenario } = fixture(t);
  mkdirSync(path.join(root, 'output/private'), { recursive: true });
  writeFileSync(path.join(root, 'output/private/invite.png'), png);
  assert.throws(() => inside(root, 'output/private/invite.png'), /non-private/);
  symlinkSync('/etc/hosts', path.join(root, 'outside.png'));
  assert.throws(() => inside(root, 'outside.png'), /inside/);
  assert.throws(
    () => registerCapture(root, { ...scenario, sensitive: true }, 'capture.png', {}),
    /Sensitive/,
  );
});
test('missing scenarios and historical references never claim current coverage', (t) => {
  const { root, scenario } = fixture(t);
  let result = buildGallery(root);
  assert.equal(result.counts.missing, 1);
  assert.equal(result.counts.current, 0);
  writeFileSync(
    path.join(root, 'validation/visual-review/scenarios.json'),
    JSON.stringify({
      version: 1,
      title: 'Review',
      scenarios: [
        {
          ...scenario,
          reference: { path: 'capture.png', platform: 'web', locale: 'en', theme: 'dark' },
        },
      ],
    }),
  );
  result = buildGallery(root);
  assert.equal(result.counts.reference, 1);
  assert.equal(result.counts.current, 0);
  assert.ok(result.html.includes('data:image/png;base64,'));
});
test('state readiness rejects the wrong role and error overlays', () => {
  const scenario = { id: 'TON-01', expect: ['New plan'], avoid: ['Manage group'] };
  assert.doesNotThrow(() => checkObservation(scenario, 'New plan Group'));
  assert.throws(() => checkObservation(scenario, 'New plan Manage group'), /forbidden/);
  assert.throws(() => checkObservation(scenario, 'Loading'), /Missing/);
  assert.throws(() => checkObservation(scenario, 'New plan Render Error'), /error overlay/);
});
test('standalone gallery escapes injected script terminators and uses image-bound feedback identities', () => {
  const html = galleryHtml({
    cards: [],
    title: '</script><img src=x onerror=alert(1)>',
    sourceFingerprint: 'a'.repeat(64),
    scenarios: 0,
  });
  const data = html.match(
    /<script id="gallery-data" type="application\/json">([\s\S]*?)<\/script>/,
  )![1];
  assert.ok(!data.includes('</script>'));
  assert.match(data, /\\u003c/);
  assert.match(html, /c\.sha256\|\|'missing'/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Function(scripts[0][1]));
  assert.ok(!/\b(?:dvh|svh|lvh|vh)\b/.test(html));
});
test('PNG validation refuses a wrong format and extreme dimensions', () => {
  assert.deepEqual(
    { width: pngInfo(png).width, height: pngInfo(png).height },
    { width: 1, height: 1 },
  );
  assert.throws(() => pngInfo(Buffer.from('not a screenshot')), /PNG/);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(40000, 16);
  assert.throws(() => pngInfo(huge), /dimensions/);
});

test('covered screens cannot satisfy capture readiness behind a modal', () => {
  const scenario = { id: 'ACC-01', expect: ['Account'], avoid: [] };
  assert.throws(
    () =>
      checkObservation(
        scenario,
        '@e1 [group] "Filters"\n  @e2 [group] "Account" [covered]\n    @e3 [text] "Account"',
      ),
    /Missing/,
  );
  assert.doesNotThrow(() =>
    checkObservation(scenario, '@e1 [group] "Account"\n  @e2 [text] "Your name"'),
  );
});

test('review images fit both viewport height and column width without stretching or cropping', () => {
  for (const screenshot of [
    { width: 1080, height: 2400 },
    { width: 1280, height: 844 },
  ]) {
    for (const viewport of [
      { availableWidth: 693, viewportHeight: 990, top: 176 },
      { availableWidth: 343, viewportHeight: 844, top: 176 },
      { availableWidth: 280, viewportHeight: 568, top: 204 },
      { availableWidth: 400, viewportHeight: 320, top: 176 },
    ]) {
      const fitted = reviewImageSize({ ...screenshot, ...viewport, zoomed: false })!;
      assert.ok(fitted.width <= viewport.availableWidth);
      assert.ok(fitted.height + viewport.top + 24 <= viewport.viewportHeight + 0.001);
      assert.ok(
        Math.abs(fitted.width / fitted.height - screenshot.width / screenshot.height) < 0.00001,
      );
    }
  }
});

test('zoom is explicit and returning to fit responds to a smaller window', () => {
  const image = { width: 1080, height: 2400, availableWidth: 693, viewportHeight: 990, top: 176 };
  const fitted = reviewImageSize({ ...image, zoomed: false })!;
  const zoomed = reviewImageSize({ ...image, zoomed: true })!;
  assert.equal(zoomed.width, 693);
  assert.ok(zoomed.height > fitted.height);
  const resized = reviewImageSize({ ...image, viewportHeight: 600, zoomed: false })!;
  assert.ok(resized.height < fitted.height);
  assert.equal(resized.height, 400);
  assert.equal(reviewImageSize({ ...image, availableWidth: 0, zoomed: false }), null);
});

test('real Filters and Visit history guards reject similarly named controls on backing pages', () => {
  const scenarios = loadRegistry(process.cwd()).scenarios;
  const history = scenarios.find((scenario: any) => scenario.id === 'HIS-01')!;
  assert.throws(() =>
    checkObservation(
      history,
      '[group] "My places"\n[button] "Visit history"\nFavourites\nNo visits yet\n[button] "Find a bar"',
    ),
  );
  assert.doesNotThrow(() =>
    checkObservation(history, '[group] "Visit history"\nNo visits yet\n[button] "Find a bar"'),
  );
  const filters = scenarios.find((scenario: any) => scenario.id === 'FIL-01')!;
  assert.throws(() =>
    checkObservation(filters, '[button] "Filters"\nSearch bars\nLocate me on map'),
  );
  assert.doesNotThrow(() => checkObservation(filters, 'Close filters\nChoose beer\nWhen\nReset'));
});
