// Verify map geometry on a phone when the vendor stylesheet is unavailable,
// after navigation/rotation, and when display density changes at the same size.
// Usage: node scripts/browser/map-rendering-regression.mjs [preview URL]
import assert from 'node:assert/strict';
import { launchBrowser } from './cdp.mjs';

const base = (process.argv[2] || 'http://localhost:4791').replace(/\/$/, '');
const geometry = `(() => {
  const map = document.querySelector('.maplibregl-map');
  const canvas = map?.querySelector('canvas');
  if (!canvas) return null;
  const box = map.getBoundingClientRect(), drawn = canvas.getBoundingClientRect();
  return {
    size: [map.clientWidth, map.clientHeight],
    buffer: [canvas.width, canvas.height],
    density: devicePixelRatio,
    offset: [drawn.x - box.x, drawn.y - box.y],
    drawn: [drawn.width, drawn.height],
    markers: [...map.querySelectorAll('.maplibregl-marker')].map(marker => ({
      position: getComputedStyle(marker).position,
      top: getComputedStyle(marker).top,
      left: getComputedStyle(marker).left,
      visible: marker.getBoundingClientRect().bottom > box.top && marker.getBoundingClientRect().top < box.bottom,
    })),
  };
})()`;

async function click(browser, label) {
  const point = await browser.waitFor(`(() => {
    const element = [...document.querySelectorAll('[aria-label]')].reverse().find(e => {
      if(e.getAttribute('aria-label') !== ${JSON.stringify(label)}) return false;
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    if (!element) return null;
    const r = element.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  for (const type of ['mousePressed', 'mouseReleased'])
    await browser.send('Input.dispatchMouseEvent', {
      type,
      ...point,
      button: 'left',
      clickCount: 1,
    });
}

async function inspect(browser, step) {
  await browser.waitFor(
    `(() => {
    const g = ${geometry};
    return g && g.size[0] > 0 && g.size[1] > 0 && g.markers.length > 0
      && g.buffer.every((n,i) => n === Math.round(g.size[i]*g.density));
  })()`,
    { timeout: 30000 },
  );
  const g = await browser.evaluate(geometry);
  assert.ok(
    g.offset.every((n) => Math.abs(n) < 1),
    `${step}: canvas starts at the map origin`,
  );
  assert.ok(
    g.drawn.every((n, i) => Math.abs(n - g.size[i]) < 1),
    `${step}: canvas fills the map`,
  );
  assert.ok(
    g.markers.every((m) => m.position === 'absolute' && m.top === '0px' && m.left === '0px'),
    `${step}: markers use the map origin`,
  );
  assert.ok(
    g.markers.some((m) => m.visible),
    `${step}: markers stay on the map`,
  );
  console.log(JSON.stringify({ step, ...g, markers: g.markers.length }));
}

for (const start of ['explore', 'prices']) {
  const browser = await launchBrowser({ width: 412, height: 915 });
  const metrics = (width, height, density) =>
    browser.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: density,
      mobile: true,
    });
  try {
    await browser.send('Network.enable');
    await browser.send('Network.setBypassServiceWorker', { bypass: true });
    await browser.send('Network.setBlockedURLs', { urls: ['*maplibre-gl-*.css'] });
    await browser.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await metrics(412, 915, 2.625);
    await browser.goto(`${base}/${start}`);
    if (start === 'prices') {
      await browser.waitFor(`!!document.querySelector('[aria-label^="Details for"]')`);
      await click(browser, 'Explore');
    }
    await inspect(browser, `${start}: initial map without vendor CSS`);
    await click(browser, 'Account');
    await browser.waitFor(`location.pathname === '/account'`);
    await browser.evaluate('history.back()');
    await browser.waitFor(`location.pathname === '/explore'`);
    await inspect(browser, `${start}: returned from Account`);
    await metrics(915, 412, 2.625);
    await inspect(browser, `${start}: landscape`);
    await metrics(412, 915, 2.625);
    await inspect(browser, `${start}: portrait`);
    await metrics(412, 915, 1);
    // CDP changes devicePixelRatio but omits the window/media-query change
    // events that a real browser zoom/display change emits. Deliver that event
    // while keeping the CSS box unchanged; the old map ignored it entirely.
    await browser.evaluate(`window.dispatchEvent(new Event('resize')); void 0`);
    await inspect(browser, `${start}: density changed without a size change`);
    await metrics(412, 915, 3);
    await browser.evaluate(`window.dispatchEvent(new Event('resize')); void 0`);
    await inspect(browser, `${start}: second density change`);
    // Read the real map instance from React's ref for projection/coverage
    // assertions; no app test hook or production account is needed.
    await browser.evaluate(`(() => {
      const root = document.querySelector('.maplibregl-map');
      let fiber = root[Object.keys(root).find(key => key.startsWith('__reactFiber'))];
      while (fiber) {
        for (let hook = fiber.memoizedState; hook; hook = hook.next) {
          for (const value of [hook.memoizedState, hook.memoizedState?.current]) {
            if (value?.getCanvas && value.getContainer?.() === root) {
              window.__renderingMap = value;
              value.jumpTo({center:[10,59],zoom:2});
              return;
            }
          }
        }
        fiber = fiber.return;
      }
      throw Error('Could not inspect the mounted map');
    })()`);
    await browser.waitFor(`window.__renderingMap?.isSourceLoaded('__world-overview')`, {
      timeout: 30000,
    });
    await browser.waitFor(`!!document.querySelector('[aria-label="Explore cities"]')`);
    const coverage = await browser.evaluate(`(() => {
      const map = window.__renderingMap, root = map.getContainer();
      const samples = [[20,20],[root.clientWidth-20,20],[20,root.clientHeight-20],[root.clientWidth-20,root.clientHeight-20]];
      return samples.map(point => map.queryRenderedFeatures(point, {
        layers:['__world-overview-overview-earth','__world-overview-overview-landcover','__world-overview-overview-water']
      }).length);
    })()`);
    assert.ok(
      coverage.every((count) => count > 0),
      'zooming out fills every corner beyond the regional extract',
    );
    // The pill itself is the marker button (the companion has its own button).
    const cityPills = await browser.evaluate(
      `document.querySelectorAll('button.maplibregl-marker').length`,
    );
    assert.equal(
      cityPills,
      1,
      'continental zoom has one overview instead of a stack of city names',
    );
    await click(browser, 'Explore cities');
    await browser.waitFor(
      `window.__renderingMap.getZoom() >= 4 && !document.querySelector('[aria-label="Explore cities"]')`,
    );
    console.log(
      JSON.stringify({
        step: `${start}: zoomed-out terrain and city overview`,
        coverage,
        cityPills,
      }),
    );
  } finally {
    await browser.close();
  }
}
