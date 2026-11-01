import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { mountStore } from './helpers/store-provider';
import { collectPersonalExport } from '../src/lib/personal-data-export';
import { localIdentityExport } from '../src/lib/local-identity-export';
import type { PlannedBeer } from '../src/lib/domain';

const source = readFileSync('src/app/my-data.tsx', 'utf8');
const start = source.indexOf('  async function exportData() {');
const end = source.indexOf('\n  return (', start);
assert.ok(start >= 0 && end > start);
// Execute the actual screen handler and collector with the actual StoreProvider;
// replace only external/session/platform boundaries. No sync or archive exists.
const handler = transformSync(source.slice(start, end), { loader: 'ts' }).code;
const beer: PlannedBeer = {
  id: 'private-stop',
  city: 'oslo',
  currency: 'NOK',
  kind: 'bar',
  venueId: 'oslo-private',
  venue: 'Private stop',
  beer: '',
  price: 0,
  ml: 0,
  done: false,
  note: 'Unsynced private note',
  condition: '',
  addedAt: '2026-10-23',
};
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

function exportHandler(store: ReturnType<typeof mountStore>['value']) {
  const files: string[] = [],
    errors: string[] = [];
  const deps = {
    backend: {
      ensureGroups: async () => {},
      query: async () => ({ page: [], isDone: true, continueCursor: '' }),
      mergedIdentityOrigins: async () => ({ origins: [] }),
    },
    busy: false,
    setBusy: () => {},
    setError: (value: string) => errors.push(value),
    setMessage: () => {},
    collectPersonalExport,
    makeFunctionReference: (name: string) => name,
    profile: { displayName: 'Guest' },
    store,
    journal: { pending: [], entries: [] },
    state: { status: 'active', personId: 'guest' },
    localIdentityExport,
    readState: async () => null,
    t: (value: string) => value,
    saveDataExport: async (value: string) => {
      files.push(value);
    },
  };
  return {
    files,
    errors,
    run: new Function(
      'deps',
      `const BACKEND_URL='https://gaute.beer';const {${Object.keys(deps).join(',')}}=deps;\n${handler}\nreturn exportData;`,
    )(deps) as () => Promise<void>,
  };
}

test('an unsynced guest exports the saved private plan while viewing a different group plan', async (t) => {
  const group = { ...beer, id: 'group-stop', note: 'Another member’s group note' };
  const app = mountStore({ state: { plan: [group], personalPlan: [beer] }, shared: true });
  t.after(app.close);
  await flush();
  assert.equal(app.value.shared, true);
  assert.equal(app.value.plan[0].id, group.id);
  const proof = exportHandler(app.value);
  await proof.run();
  assert.deepEqual(proof.errors, ['']);
  assert.equal(proof.files.length, 1);
  const data = JSON.parse(proof.files[0]);
  assert.deepEqual(data.local.privatePlan, [beer]);
  assert.equal(proof.files[0].includes(group.note), false);
  assert.equal(data.sections['private-sync'].records.length, 0);
  assert.equal(data.local.savedProfiles[0].localArchive, null);
});

test('a failed saved-private-plan read prevents handing a partial export to the system', async (t) => {
  const app = mountStore({
    state: { plan: [beer] },
    shared: true,
    read: async (key) => {
      if (key === 'personalPlan') throw Error('Private plan storage unavailable');
      return key === 'plan' ? [beer] : null;
    },
  });
  t.after(app.close);
  await flush();
  const proof = exportHandler(app.value);
  await proof.run();
  assert.deepEqual(proof.files, []);
  assert.equal(proof.errors.at(-1), 'Private plan storage unavailable');
});
