// Browser regression for hidden-screen rendering on web.
//
// Usage: node scripts/browser/navigation-regression.mjs [baseUrl] [--social] [--allow-unverified]
// Defaults to GAUTE_BROWSER_URL or http://localhost:4791 (`npm run preview`).
// It opens the price list (Explore's List view) with the full local catalogue,
// switches tabs and pushes stack screens on top, then asserts that the hidden
// price list stays bounded
// and that the page keeps answering. It also returns to Explore from a pushed
// screen without map work, and recovers a failed map download with Retry.
//
// Manage friends needs a guest account session. `--social` runs against the
// isolated application backend (`npm run preview:social`): it chooses a
// synthetic name there and requires Manage friends. Without it Manage friends
// is reported UNVERIFIED and the run fails unless `--allow-unverified` is given.
// It never changes production, shared or real account data.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { launchBrowser } from './cdp.mjs';

const args = process.argv.slice(2);
const social = args.includes('--social');
const allowUnverified = args.includes('--allow-unverified');
const base = (
  args.find((arg) => !arg.startsWith('--')) ||
  process.env.GAUTE_BROWSER_URL ||
  'http://localhost:4791'
).replace(/\/$/, '');
// A phone viewport shows a handful of cards; hidden lists must not exceed what
// one visible window plus FlashList's draw distance needs.
const MAX_MOUNTED_ROWS = 60;
const MAX_DOM_NODES = 8000;
const MAX_LONG_TASK_MS = 1500;
// Returning to an already drawn map must not redo its camera or marker work.
const MAX_MAP_RETURN_TASK_MS = 400;

const observe = `
  window.__longTasks = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__longTasks.push(Math.round(entry.duration));
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
`;
const metrics = `(() => ({
  nodes: document.getElementsByTagName('*').length,
  rows: document.querySelectorAll('[aria-label^="Details for"]').length,
  longest: Math.max(0, ...window.__longTasks.splice(0)),
  path: location.pathname,
}))()`;
// A visible, unobscured control by its accessible label, or a button by its text.
const visibleCenter = (label) => `(() => {
  const reachable = (element) => {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return hit && (hit === element || element.contains(hit));
  };
  const node =
    [...document.querySelectorAll('[aria-label="${label}"]')].reverse().find(reachable) ??
    [...document.querySelectorAll('button,[role="button"],[role="tab"]')]
      .reverse()
      .find((element) => element.innerText.trim() === '${label}' && reachable(element));
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
})()`;

async function main() {
  const browser = await launchBrowser({ width: 390, height: 844 });
  const steps = [];
  try {
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: observe });
    const started = Date.now();
    await browser.goto(base + '/prices');
    await browser.waitFor(`document.querySelectorAll('[aria-label^="Details for"]').length > 0`, {
      timeout: 90000,
    });
    steps.push({ step: 'prices ready', ms: Date.now() - started });
    // Startup evidence: which catalogue scopes were requested before prices
    // showed, and how much JavaScript the Prices screen needed.
    const startup = await browser.evaluate(`(() => {
      const entries = performance.getEntriesByType('resource');
      const ready = performance.now();
      return {
        catalogue: entries
          .filter((entry) => entry.name.includes('/api/catalogue'))
          .map((entry) => ({
            cities: new URL(entry.name).searchParams.get('cities'),
            start: Math.round(entry.startTime),
            end: Math.round(entry.responseEnd),
            kib: Math.round(entry.decodedBodySize / 1024),
          })),
        scripts: entries
          .filter((entry) => entry.initiatorType === 'script' || entry.name.endsWith('.js'))
          .map((entry) => ({
            file: entry.name.split('/').pop().replace(/-[0-9a-f]{32}/, ''),
            kib: Math.round(entry.decodedBodySize / 1024),
          })),
        ready: Math.round(ready),
      };
    })()`);
    console.log('catalogue requests before prices were usable:');
    console.table(startup.catalogue);
    console.log('scripts loaded:');
    console.table(startup.scripts);
    assert.notEqual(startup.catalogue[0]?.cities, 'all', 'the selected city loads on its own');
    assert.ok(
      !startup.scripts.some((script) => script.file.startsWith('map-views')),
      'Prices does not download the map engine',
    );
    await settle(browser);
    const record = async (step) => {
      const probe = Date.now();
      const value = { ...(await browser.evaluate(metrics, 20000)), probeMs: Date.now() - probe };
      steps.push({ step, ...value });
      return value;
    };
    const prices = await record('prices');
    assert.ok(prices.rows > 0 && prices.rows <= MAX_MOUNTED_ROWS, `prices rows ${prices.rows}`);

    const click = async (label) => {
      const point = await browser.waitFor(visibleCenter(label), { timeout: 20000 });
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
        await browser.send(
          'Input.dispatchMouseEvent',
          { type, x: point.x, y: point.y, button: 'left', clickCount: 1 },
          20000,
        );
      await settle(browser);
    };
    const unverified = [];
    const shown = (label) => browser.evaluate(visibleCenter(label), 20000);
    const visit = async (label, expected) => {
      await click(label);
      const value = await record(`${label} -> ${expected}`);
      assert.equal(value.path, expected, `${label} opens ${expected}`);
      assert.ok(value.rows <= MAX_MOUNTED_ROWS, `${label}: ${value.rows} mounted price rows`);
      assert.ok(value.nodes <= MAX_DOM_NODES, `${label}: ${value.nodes} DOM nodes`);
      assert.ok(value.probeMs < 2000, `${label}: page answered after ${value.probeMs}ms`);
    };

    // The price list is Explore's List view: the Explore tab opens the map.
    const openPrices = async () => {
      await visit('Explore', '/explore');
      await visit('List', '/prices');
    };
    // A fresh browser gets the welcome dialog over the app first.
    if (await browser.waitFor(visibleCenter('Not now'), { timeout: 15000 }).catch(() => null))
      await click('Not now');
    // Before anything opens Explore, so the map's code is not loaded yet.
    await mapChecks(browser, click, record, steps);
    // Community first: Manage friends only exists with an account session.
    await visit('Community', '/community');
    if (social) await chooseName(browser, click);
    const manage = social
      ? await browser.waitFor(visibleCenter('Manage friends'), { timeout: 60000 }).catch(() => null)
      : await shown('Manage friends');
    if (social) assert.ok(manage, 'Manage friends is shown with the isolated account session');
    // Account is always available from the header; it is never optional.
    assert.ok(await shown('Account'), 'Account is shown');
    const sequence = [
      ['Account', '/account'],
      ['Prices'],
      ['Community', '/community'],
      ['Manage friends', '/manage-friends'],
      ['Prices'],
      ['Account', '/account'],
      ['Prices'],
    ];
    for (const [label, expected] of sequence) {
      if (label === 'Manage friends' && !manage) {
        unverified.push('Manage friends: no account session (run with --social)');
        steps.push({ step: 'UNVERIFIED Manage friends (no account session)' });
        continue;
      }
      if (label === 'Prices') await openPrices();
      else await visit(label, expected);
    }

    // Rapid switches without waiting for the list to settle.
    for (let round = 0; round < 4; round++)
      for (const label of ['Community', 'Explore', 'Tonight', 'Explore']) {
        const point = await browser.evaluate(visibleCenter(label), 20000);
        assert.ok(point, `${label} tab is shown for rapid switching`);
        for (const type of ['mousePressed', 'mouseReleased'])
          await browser.send('Input.dispatchMouseEvent', {
            type,
            x: point.x,
            y: point.y,
            button: 'left',
            clickCount: 1,
          });
      }
    await settle(browser);
    await click('List');
    const final = await record('after rapid switches');
    assert.ok(final.rows > 0, 'Prices list is shown again after returning');
    assert.ok(final.rows <= MAX_MOUNTED_ROWS, `rapid: ${final.rows} mounted price rows`);
    const slow = steps.filter((step) => step.step !== 'prices' && step.longest >= MAX_LONG_TASK_MS);
    assert.deepEqual(slow, [], 'navigation caused a long main-thread task');
    if (unverified.length) {
      console.log(`UNVERIFIED (${unverified.length}):\n- ` + unverified.join('\n- '));
      assert.ok(allowUnverified, 'Some required steps were not verified; see UNVERIFIED above.');
      console.log('PASS with unverified steps (--allow-unverified)');
    } else console.log('PASS: every step verified');
  } finally {
    console.table(steps);
    await browser.close();
  }
}

/** Choose a synthetic name in the isolated backend if the account has none yet. */
async function chooseName(browser, click) {
  const input = `document.querySelector('[aria-label="Your name"]')`;
  const needed = await browser
    .waitFor(`!!(${input} || document.querySelector('[aria-label="Manage friends"]'))`, {
      timeout: 60000,
    })
    .then(() => browser.evaluate(`!!${input}`));
  if (!needed) return;
  await browser.evaluate(`${input}.focus()`);
  await browser.send('Input.insertText', { text: 'Regression Runner' });
  await click('Save name');
}

/**
 * Explore loads MapLibre lazily. A failed download shows Retry in the map area
 * while the rest of the app keeps working; Retry downloads it again. Returning
 * from a pushed screen then redraws nothing: same size, same view.
 */
async function mapChecks(browser, click, record, steps) {
  await browser.send('Network.enable');
  // The offline shell would answer from its cache; this checks the network path.
  await browser.send('Network.setBypassServiceWorker', { bypass: true });
  await browser.send('Network.setBlockedURLs', { urls: ['*map-views*'] });
  await click('Explore');
  await browser.waitFor(`document.body.innerText.includes('This part of Gaute couldn’t load')`, {
    timeout: 30000,
  });
  steps.push({ step: 'map download failed: Retry shown in place' });
  await click('List');
  const prices = await record('Prices after a failed map download');
  assert.equal(prices.path, '/prices', 'navigation keeps working after a failed map download');
  await click('Explore');
  await browser.send('Network.setBlockedURLs', { urls: [] });
  await click('Retry');
  await browser.waitFor(`!!document.querySelector('.maplibregl-canvas')`, { timeout: 60000 });
  steps.push({ step: 'map Retry downloaded the map' });
  await settle(browser);
  await delay(1500);
  await record('Explore with map');

  // Watch the map from here on: resizes reset its canvas, markers are DOM nodes.
  await browser.evaluate(`(() => {
    const map = document.querySelector('.maplibregl-map');
    window.__mapWork = { mutations: 0, canvasResets: 0 };
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' && record.target.classList?.contains('maplibregl-canvas'))
          window.__mapWork.canvasResets++;
        else window.__mapWork.mutations += record.addedNodes.length + record.removedNodes.length;
      }
    }).observe(map, { subtree: true, childList: true, attributes: true, attributeFilter: ['width', 'height'] });
    window.__longTasks.splice(0);
  })()`);
  await click('Account');
  await record('Explore -> Account');
  const started = Date.now();
  await browser.evaluate('history.back()');
  await browser.waitFor(`location.pathname === '/explore'`, { timeout: 20000 });
  await settle(browser);
  const back = await record('Account -> back to Explore');
  const work = await browser.evaluate('window.__mapWork');
  steps.push({ step: 'map work on return', ...work, ms: Date.now() - started });
  assert.equal(work.canvasResets, 0, 'returning to the map does not resize its canvas');
  assert.equal(work.mutations, 0, 'returning to the map does not rebuild its markers');
  assert.ok(
    back.longest < MAX_MAP_RETURN_TASK_MS,
    `returning to the map took a ${back.longest}ms main-thread task`,
  );
}

async function settle(browser) {
  // Two frames plus a short idle period let React commit and FlashList measure.
  await browser.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    20000,
  );
  await delay(700);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
