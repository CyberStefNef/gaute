// Browser regression for connection notices and offline prices on web.
//
// Usage: node scripts/browser/connection-regression.mjs [origin]
// Requires the isolated application backend and its preview with the offline
// shell: `node scripts/validate-social-auth.mjs --application --serve`, then
// `GAUTE_PREVIEW_OFFLINE=1 npm run preview:social`. The origin defaults to the
// one in output/application-preview.json. Everything it creates (a synthetic
// guest, its name and one shared plan) lives in that disposable backend.
//
// It proves that:
// - a cold start never shows "Offline" while the account and group reconnect;
// - a device that is really offline shows "Offline", and reconnecting clears it;
// - a service that does not answer while the device is online shows
//   "Gaute is not responding", never "Offline";
// - an offline reload shows saved prices for every saved city, not only the
//   selected one, and reconnecting revalidates them instead of downloading again.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { launchBrowser } from './cdp.mjs';

const OFFLINE = 'Offline';
const UNREACHABLE = 'Gaute is not responding';
const SESSION = 'Could not connect to your Gaute account';
const origin = (
  process.argv[2] || JSON.parse(readFileSync('output/application-preview.json', 'utf8')).origin
).replace(/\/$/, '');
assert.match(origin, /^http:\/\/localhost:\d+$/, 'Use the isolated local application preview.');

const toasts = `[...document.querySelectorAll('[data-sonner-toast]')].map((node) => node.innerText).join(' | ')`;
const visibleCenter = (label) => `(() => {
  const node = [...document.querySelectorAll('[aria-label="${label}"]')].reverse().find((element) => {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return hit && (hit === element || element.contains(hit));
  }) ?? [...document.querySelectorAll('button,[role="button"],[role="tab"]')].reverse().find((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width && rect.height && element.innerText.trim() === '${label}';
  });
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
})()`;

async function main() {
  const browser = await launchBrowser({ width: 390, height: 844 });
  const results = [];
  const step = (name, detail = '') => {
    results.push({ step: name, detail });
    console.log(`PASS: ${name}${detail ? ` (${detail})` : ''}`);
  };
  const click = async (label, timeout = 30000) => {
    const point = await browser.waitFor(visibleCenter(label), { timeout });
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await browser.send('Input.dispatchMouseEvent', {
        type,
        x: point.x,
        y: point.y,
        button: 'left',
        clickCount: 1,
      });
    await delay(400);
  };
  const text = () => browser.evaluate('document.body.innerText');
  /** Collect every toast shown during a period, so a brief false one is caught too. */
  const watchToasts = async (ms) => {
    const seen = new Set();
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const current = await browser.evaluate(toasts).catch(() => '');
      if (current) seen.add(current);
      await delay(250);
    }
    return [...seen];
  };
  const offline = (value) =>
    browser.send('Network.emulateNetworkConditions', {
      offline: value,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  // DevTools network emulation neither closes open sockets nor blocks socket
  // handshakes. A real outage ends a socket abnormally (code 1006) and new ones
  // cannot connect: record the page's sockets, end them that way, refuse new
  // ones and block the backend's request paths for as long as the outage lasts.
  const BACKEND = ['*/api/query*', '*/api/mutation*', '*/api/action*', '*/convex-http/*'];
  const outage = async (active) => {
    await browser.send('Network.setBlockedURLs', { urls: active ? BACKEND : [] });
    // URL blocking does not cover WebSockets; the page's socket shim does.
    await browser.evaluate(`window.__socketsBlocked = ${active}; true`);
    if (active)
      await browser.evaluate(`window.__sockets.splice(0).forEach((socket) => {
        const closed = socket.onclose;
        socket.onclose = null;
        socket.close();
        closed?.call(socket, new CloseEvent('close', { code: 1006 }));
      }); true`);
  };
  try {
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__sockets = [];
        window.__socketsBlocked = false;
        const NativeWebSocket = window.WebSocket;
        window.WebSocket = class extends NativeWebSocket {
          constructor(url, ...rest) {
            // During an outage a new socket cannot reach the service (refused port).
            super(window.__socketsBlocked ? 'ws://127.0.0.1:9/' : url, ...rest);
            window.__sockets.push(this);
          }
        };
      `,
    });
    await browser.send('Network.enable');
    await browser.goto(origin + '/prices');
    await browser.waitFor(`document.querySelectorAll('[aria-label^="Details for"]').length > 0`, {
      timeout: 90000,
    });

    // A guest with a name and one shared plan, all in the disposable backend.
    await click('Friends');
    const named = await browser.waitFor(
      `document.querySelector('[aria-label="Your name"]') ? 'unnamed' : document.body.innerText.includes('Manage friends') ? 'named' : ''`,
      { timeout: 60000 },
    );
    if (named === 'unnamed') {
      await browser.evaluate(`document.querySelector('[aria-label="Your name"]').focus()`);
      await browser.send('Input.insertText', { text: 'Connection Runner' });
      await click('Save name');
      await browser.waitFor(`document.body.innerText.includes('Manage friends')`, {
        timeout: 30000,
      });
    }
    await click('Tonight');
    await click('Your groups');
    // The saved name loads a moment after the page; creating needs it.
    await browser.waitFor(
      `(() => { const text = document.body.innerText; return !text.includes('Add your name in Account') && /Create shared plan|· Admin/.test(text); })()`,
      { timeout: 30000 },
    );
    if (!(await text()).includes('· Admin')) {
      await click('Create shared plan');
      await browser.waitFor(`document.body.innerText.includes('· Admin')`, {
        timeout: 30000,
      });
    }
    step('isolated guest has a name and a shared plan');

    // Cold start with a saved session and group: connecting is not "Offline".
    await browser.goto(origin + '/tonight');
    const startup = await watchToasts(12000);
    assert.ok(
      !startup.some((toast) => [OFFLINE, UNREACHABLE, SESSION].some((m) => toast.includes(m))),
      `cold start showed a connection problem: ${startup.join(' / ')}`,
    );
    step('cold start reconnects without a false Offline notice', startup.join(' / ') || 'none');

    // HTTP can fail independently of a healthy live socket. Trigger a refresh,
    // then recover only HTTP: no edits, Retry click or socket reconnect may be needed.
    const socketsBefore = await browser.evaluate('window.__sockets.length');
    await browser.send('Network.setBlockedURLs', { urls: BACKEND });
    await browser.evaluate("window.dispatchEvent(new Event('online')); true");
    await browser.waitFor(`${toasts}.includes('${UNREACHABLE}')`, { timeout: 30000 });
    assert.ok(!(await browser.evaluate(toasts)).includes(OFFLINE));
    await browser.send('Network.setBlockedURLs', { urls: [] });
    await browser.waitFor(`!${toasts}.includes('${UNREACHABLE}')`, { timeout: 45000 });
    assert.equal(
      await browser.evaluate('window.__sockets.length'),
      socketsBefore,
      'HTTP recovery must not depend on another socket connection',
    );
    step('an HTTP-only outage recovers automatically with an empty queue and a live socket');

    // The device really goes offline; the notice waits its grace period first.
    await offline(true);
    await outage(true);
    const detected = Date.now();
    await browser.waitFor(`${toasts}.includes('${OFFLINE}')`, { timeout: 30000 });
    step('a real device outage shows Offline', `${Math.round((Date.now() - detected) / 1000)}s`);
    await offline(false);
    await outage(false);
    await browser.waitFor(`!${toasts}.includes('${OFFLINE}')`, { timeout: 30000 });
    step('reconnecting clears the Offline notice');

    // The service stops answering while the device stays online: its socket
    // drops and every new request to it fails.
    await outage(true);
    const notices = await watchToasts(15000);
    assert.ok(
      notices.some((toast) => toast.includes(UNREACHABLE)),
      `an online service outage was not reported: ${notices.join(' / ')}`,
    );
    assert.ok(
      !(await browser.evaluate(toasts)).includes(OFFLINE),
      'an online service outage must not end as Offline',
    );
    step('an online service outage says Gaute is not responding', notices.join(' / '));
    await outage(false);
    const answered = Date.now();
    // The socket reconnects on its own backoff (at most about 16 s apart).
    await browser.waitFor(`!${toasts}.includes('${UNREACHABLE}')`, { timeout: 90000 });
    step(
      'the service answering again clears the notice',
      `${Math.round((Date.now() - answered) / 1000)}s`,
    );

    // Offline reload: every saved city's prices come from this device.
    const catalogueRequests = `performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/api/catalogue')).map((entry) => ({ cities: new URL(entry.name).searchParams.get('cities'), status: entry.responseStatus }))`;
    await browser.goto(origin + '/prices');
    // Wait until every city has loaded and the background pass went quiet.
    let loaded = [];
    for (let quiet = 0; quiet < 10;) {
      await delay(1000);
      const now = await browser.evaluate(catalogueRequests);
      quiet = now.length === loaded.length && now.length > 1 ? quiet + 1 : 0;
      loaded = now;
    }
    // Saving runs in idle time after each city; give the last one a moment.
    await delay(5000);
    step('online start loaded every city one at a time', loaded.map((r) => r.cities).join(', '));
    await offline(true);
    await browser.goto(origin + '/prices');
    await browser.waitFor(`document.querySelectorAll('[aria-label^="Details for"]').length > 0`, {
      timeout: 60000,
    });
    assert.deepEqual(
      await browser.evaluate(catalogueRequests),
      [],
      'an offline cold start pauses catalogue requests until reconnect',
    );
    // Search a venue that only exists outside the selected city.
    const point = await browser.waitFor(visibleCenter('Search bars'), { timeout: 20000 });
    for (const type of ['mousePressed', 'mouseReleased'])
      await browser.send('Input.dispatchMouseEvent', {
        type,
        x: point.x,
        y: point.y,
        button: 'left',
        clickCount: 1,
      });
    await browser.send('Input.insertText', { text: 'Malmö' });
    await browser.waitFor(
      `[...document.querySelectorAll('[aria-label^="Details for"]')].some((node) => /Malmö/.test(node.innerText))`,
      { timeout: 30000 },
    );
    assert.ok(
      !(await text()).includes('Some cities’ prices couldn’t load'),
      'every saved city was restored offline',
    );
    step('an offline reload searches saved prices in another city (Malmö)');
    await offline(false);
    // Query refetches on reconnect: the selected city first, then the rest.
    let revalidated = [];
    for (let waited = 0; revalidated.length < 2; waited += 500) {
      assert.ok(
        waited < 60000,
        `no refresh after reconnecting: ${JSON.stringify(await browser.evaluate(catalogueRequests))}`,
      );
      await delay(500);
      revalidated = (await browser.evaluate(catalogueRequests)).filter((row) => row.status);
    }
    assert.ok(
      revalidated.every((row) => row.status === 304),
      `saved cities must revalidate, not download again: ${JSON.stringify(revalidated)}`,
    );
    step(
      'reconnecting revalidates the saved cities with their validators (304)',
      revalidated.map((row) => row.cities).join(', '),
    );
    console.table(results);
  } catch (error) {
    // Show where it stopped: the page text and any notices on screen.
    console.error(
      'Page at failure:',
      await browser
        .evaluate(`location.pathname + '\\n' + document.body.innerText.slice(0, 2000)`)
        .catch(() => ''),
    );
    throw error;
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
