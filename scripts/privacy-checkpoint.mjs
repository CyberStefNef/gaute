import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  openSync,
  fsyncSync,
  closeSync,
  rmSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference as ref } from 'convex/server';
import {
  sealPrivacyCheckpoint,
  openPrivacyCheckpoint,
} from '../server/maintenance/privacy-checkpoint.ts';
import { privacyReplayPlan } from '../convex/privacyReplayPlan.ts';
import { securityTables, authSecurityModels } from '../convex/privacySecurity.ts';
const [command, ...argv] = process.argv.slice(2),
  options = {};
for (let i = 0; i < argv.length; i++) {
  const key = argv[i];
  if (!key.startsWith('--')) throw Error('Use named administrative options.');
  if (['--allow-remote'].includes(key)) options[key] = true;
  else options[key] = argv[++i];
}
const need = (name) => {
  if (typeof options[name] !== 'string' || !options[name]) throw Error(`Missing ${name}.`);
  return options[name];
};
const ring = JSON.parse(readFileSync(need('--key-file'), 'utf8'));
function timestamp(name) {
  const value = Date.parse(need(name));
  if (!Number.isSafeInteger(value)) throw Error(`Invalid ${name}.`);
  return value;
}
function atomic(file, value) {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
  const temp = file + '.pending';
  const fd = openSync(temp, 'wx', 0o600);
  writeFileSync(fd, JSON.stringify(value));
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, file);
  const directory = openSync(path.dirname(path.resolve(file)), 'r');
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}
function envFile() {
  const file = need('--env-file'),
    values = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (value.startsWith('"')) value = JSON.parse(value);
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    values[m[1]] = value;
  }
  const url = new URL(values.CONVEX_SELF_HOSTED_URL ?? '');
  if (
    !options['--allow-remote'] &&
    !['localhost', '127.0.0.1', '172.17.0.1'].includes(url.hostname)
  )
    throw Error('A remote administrative target requires --allow-remote. No target was changed.');
  if (!values.CONVEX_SELF_HOSTED_ADMIN_KEY)
    throw Error('Protected self-hosted administrative configuration is required.');
  return { file, values };
}
async function client() {
  const { values } = envFile();
  const api = new ConvexHttpClient(values.CONVEX_SELF_HOSTED_URL, { logger: false });
  api.setAdminAuth(values.CONVEX_SELF_HOSTED_ADMIN_KEY);
  return api;
}
function publicRows(rows) {
  return rows.map(({ _id, _creationTime, ...value }) => value);
}
async function pages(api, name, args) {
  const rows = [];
  let cursor = null;
  const seen = new Set();
  for (;;) {
    const page = await api.consistentQuery(ref(name), {
      ...args,
      paginationOpts: { cursor, numItems: 100 },
    });
    rows.push(...page.page);
    if (rows.length > 1_000_000)
      throw Error('Administrative checkpoint exceeds its bounded record limit.');
    if (page.isDone) return rows;
    if (!page.continueCursor || seen.has(page.continueCursor))
      throw Error('Checkpoint pagination stopped. Nothing was saved.');
    cursor = page.continueCursor;
    seen.add(cursor);
  }
}
if (command === 'export') {
  const api = await client(),
    fence = await api.mutation(ref('privacyLedger:fence'), {}),
    security = [];
  for (const table of securityTables)
    security.push({ table, rows: await pages(api, 'privacySecurity:page', { table }) });
  for (const table of authSecurityModels)
    security.push({
      table,
      component: 'betterAuth',
      rows: await pages(api, 'privacySecurity:authPage', { model: table }),
    });
  const records = publicRows(await pages(api, 'privacyLedger:page', {}));
  const checkpoint = {
    version: 1,
    sourceInstance: need('--instance'),
    generatedAt: Date.now(),
    retainedFrom: 0,
    fenceId: fence.fenceId,
    security,
    records,
  };
  atomic(need('--out'), sealPrivacyCheckpoint(checkpoint, ring));
  console.log(
    JSON.stringify({
      saved: true,
      records: records.length,
      securityTables: security.length,
      maintenanceStartedAt: new Date(fence.startedAt).toISOString(),
    }),
  );
} else if (['verify', 'restore-security', 'admit'].includes(command)) {
  const envelope = JSON.parse(readFileSync(need('--checkpoint'), 'utf8'));
  const value = openPrivacyCheckpoint(envelope, ring, {
    sourceInstance: need('--instance'),
    maintenanceStartedAt: timestamp('--maintenance-started-at'),
    backupCreatedAt: timestamp('--backup-created-at'),
  });
  if (
    !value.fenceId ||
    !Array.isArray(value.security) ||
    value.security.length !== securityTables.length + authSecurityModels.length
  )
    throw Error('The complete encrypted ownership/capability checkpoint is required.');
  const valid = new Set([
    ...securityTables.map((table) => table),
    ...authSecurityModels.map((table) => 'betterAuth:' + table),
  ]);
  const seen = new Set();
  for (const entry of value.security) {
    const key = (entry.component ? entry.component + ':' : '') + entry.table;
    if (!valid.has(key) || seen.has(key) || !Array.isArray(entry.rows))
      throw Error('Security checkpoint table coverage is invalid.');
    seen.add(key);
  }
  privacyReplayPlan(value.records);
  if (command === 'restore-security') {
    const api = await client();
    await api.mutation(ref('privacyLedger:fence'), {});
    const { file } = envFile(),
      outputDir = need('--work-dir');
    mkdirSync(outputDir, { recursive: true, mode: 0o700 });
    for (const entry of value.security) {
      const temp = path.join(
        outputDir,
        `security-${entry.component ?? 'root'}-${entry.table}.jsonl`,
      );
      writeFileSync(
        temp,
        entry.rows.map((row) => JSON.stringify(row)).join('\n') + (entry.rows.length ? '\n' : ''),
        { mode: 0o600, flag: 'wx' },
      );
      try {
        execFileSync(
          process.execPath,
          [
            'node_modules/convex/bin/main.js',
            'import',
            '--yes',
            '--replace',
            '--table',
            entry.table,
            ...(entry.component ? ['--component', entry.component] : []),
            temp,
            '--env-file',
            file,
          ],
          { stdio: 'pipe', timeout: 180000, env: { ...process.env, EXPO_NO_DOTENV: '1' } },
        );
      } catch {
        throw Error(
          `Restoring administrative security table ${entry.component ?? 'root'}/${entry.table} failed. Maintenance stays closed.`,
        );
      } finally {
        rmSync(temp, { force: true });
      }
    }
    console.log(
      JSON.stringify({
        securityRestored: true,
        tables: value.security.length,
        maintenanceStillClosed: true,
      }),
    );
  }
  if (command === 'admit') {
    // Compare every current table, including IDs and private operation receipts.
    // A fresh consistent reader must be used after import, not the pre-import view.
    const api = await client();
    for (const entry of value.security) {
      const actual = await pages(
        api,
        entry.component ? 'privacySecurity:authPage' : 'privacySecurity:page',
        entry.component ? { model: entry.table } : { table: entry.table },
      );
      const canonical = (rows) =>
        JSON.stringify(
          rows
            .map((row) =>
              JSON.stringify(
                Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b))),
              ),
            )
            .sort(),
        );
      if (canonical(actual) !== canonical(entry.rows))
        throw Error(
          `Restore admission denied: ${entry.component ?? 'root'}/${entry.table} differs from the authenticated current checkpoint.`,
        );
    }
    await api.mutation(ref('privacyLedger:admit'), {});
    console.log(JSON.stringify({ admitted: true, externalFenceStillRequired: true }));
  }
  console.log(
    JSON.stringify({
      verified: true,
      records: value.records.length,
      securityTables: value.security.length,
      digest: createHash('sha256').update(JSON.stringify(envelope)).digest('hex'),
    }),
  );
} else
  throw Error(
    'Use export, verify, restore-security or admit. This command never deploys functions, imports a historical backup or clears the external restore fence.',
  );
