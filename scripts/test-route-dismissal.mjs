import { chromium, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

// Run against a local release or the public app. Only walking responses are
// controlled: no test groups, saved routes or user data are written.
const base = process.env.ROUTE_TEST_BASE || 'http://localhost:4793';
const output = process.env.ROUTE_TEST_OUTPUT || 'output/route-dismiss-regression';
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  headless: true,
  args: ['--no-sandbox'],
});
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  serviceWorkers: 'block',
});
const errors = [],
  dismissed = [],
  releases = [];
let fail = false,
  delay = false;
page.on('pageerror', (error) => errors.push(error.message));
await page.route('https://routing.openstreetmap.de/**', async (route) => {
  if (delay) await new Promise((resolve) => releases.push(resolve));
  if (fail) {
    await route.fulfill({ status: 503, body: 'Test walking service failure' }).catch(() => {});
    return;
  }
  const url = new URL(route.request().url());
  const points = url.pathname
    .split('/')
    .at(-1)
    .split(';')
    .map((point) => point.split(',').map(Number));
  const json = url.pathname.includes('/table/')
    ? {
        code: 'Ok',
        durations: points.map((_, i) => points.map((_, j) => (i === j ? 0 : 100))),
        distances: points.map((_, i) => points.map((_, j) => (i === j ? 0 : 800))),
      }
    : {
        code: 'Ok',
        routes: [{ distance: 1500, duration: 900, geometry: { coordinates: points } }],
      };
  await route.fulfill({ json }).catch(() => {});
});
const actions = page.getByRole('button', { name: /^Dismiss .+ and replan route$/ });
async function assertExcluded() {
  for (const name of dismissed) {
    await expect(
      page.getByRole('button', { name: `Dismiss ${name} and replan route`, exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: new RegExp(`^Route stop \\d+: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      }),
    ).toHaveCount(0);
    // Map stop markers use a numbered label without the Route stop prefix.
    await expect(
      page.getByRole('button', {
        name: new RegExp(`^\\d+: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      }),
    ).toHaveCount(0);
  }
}
async function dismissFirst() {
  const label = await actions.first().getAttribute('aria-label');
  dismissed.push(label.slice('Dismiss '.length, -' and replan route'.length));
  await actions.first().scrollIntoViewIfNeeded();
  await actions.first().click();
  await assertExcluded();
}
try {
  await page.goto(base + '/route', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Plan a route', exact: true }).click();
  await expect(actions).toHaveCount(3);

  fail = true;
  await dismissFirst();
  await expect(page.getByRole('alert')).toContainText('unavailable');
  await expect(
    page.getByRole('button', { name: 'Open walking directions', exact: true }),
  ).toBeDisabled();
  await assertExcluded();
  fail = false;
  await page.getByRole('button', { name: 'Replan route', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Open walking directions', exact: true }),
  ).toBeEnabled();
  await assertExcluded();

  for (let i = 0; i < 3; i++) {
    await dismissFirst();
    await expect(
      page.getByRole('button', { name: 'Open walking directions', exact: true }),
    ).toBeEnabled();
    await assertExcluded();
  }

  delay = true;
  await dismissFirst();
  await dismissFirst();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  delay = false;
  releases.splice(0).forEach((resolve) => resolve());
  await expect(
    page.getByRole('button', { name: 'Open walking directions', exact: true }),
  ).toBeDisabled();
  await assertExcluded();
  await page.getByRole('button', { name: 'Replan route', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Open walking directions', exact: true }),
  ).toBeEnabled();
  await assertExcluded();
  await page.screenshot({ path: output + '/mobile.png', fullPage: true });
  if (errors.length) throw Error(errors.join('\n'));
  writeFileSync(
    output + '/result.json',
    JSON.stringify(
      {
        passed: true,
        base,
        dismissed,
        routing: 'Controlled failures and delays',
        checks: [
          'immediate removal from itinerary and map',
          'failure retains exclusions',
          'retry excludes removed pubs',
          'repeated dismissals',
          'multiple dismissals while recalculating',
          'cancellation retains exclusions',
          'late responses cannot restore pubs',
        ],
      },
      null,
      2,
    ),
  );
  console.log('Passed route dismissal regression checks:', dismissed.join(', '));
} finally {
  releases.splice(0).forEach((resolve) => resolve());
  await browser.close();
}
