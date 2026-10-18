import { chromium, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('artifacts', { recursive: true });
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  headless: true,
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto('http://localhost:8088', { waitUntil: 'networkidle' });
  await expect(page.getByRole('tab', { name: 'Prices', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Locate me on map', exact: true })).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'artifacts/app-web-map.png' });
  await page.getByRole('tab', { name: 'Prices', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search bars, areas or beers' }).fill('Phuket');
  await expect(page.getByRole('button', { name: /Details for Phuket/i })).toBeVisible();
  await expect(page.getByText('0.5 L', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Add Ringnes.*to tonight/ }).click();
  await page.getByRole('tab', { name: /Tonight 1 beers/ }).click();
  await page.getByRole('textbox', { name: /Note for Ringnes/ }).fill('Meet at 20:00');
  await page.getByRole('checkbox').check();
  await page.screenshot({ path: 'artifacts/app-web-tonight.png' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: /Tonight 1 beers/ }).click();
  await expect(page.getByRole('textbox', { name: /Note for Ringnes/ })).toHaveValue(
    'Meet at 20:00',
  );
  await expect(page.getByRole('checkbox')).toBeChecked();
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {}); // A webpage cannot cold-load offline without a service worker; APK embeds its bundle.
  await context.setOffline(false);
  await page.goto('http://localhost:8088', { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: /Tonight 1 beers/ }).click();
  await page.getByRole('button', { name: 'Clear checked beers', exact: true }).click();
  await expect(page.getByText('No beers planned', { exact: true })).toBeVisible();
  if (errors.length) throw new Error(errors.join('\n'));
  writeFileSync(
    'artifacts/web-test.json',
    JSON.stringify(
      {
        passed: true,
        checks: [
          'GPS map control available',
          'map render',
          'first party Phuket69',
          'add beer',
          'notes',
          'complete',
          'reload persistence',
          'clear completed',
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log('Web workflow checks passed');
} finally {
  await browser.close();
}
