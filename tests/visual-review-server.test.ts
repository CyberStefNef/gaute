import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createContext, runInContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createReviewServer, reviewAccess } from '../scripts/visual-review-server.mjs';
import { reviewSyncScript } from '../scripts/visual-review-sync.mjs';

const token = 'a'.repeat(48);
const hash = 'b'.repeat(64);
const key = 'TON-01:' + hash;
const card = {
  id: 'TON-01',
  screen: 'Tonight',
  state: 'Empty',
  sha256: hash,
  platform: 'android',
  sourceFingerprint: 'c'.repeat(64),
  status: 'current',
};
const document = { cards: [card], sourceFingerprint: 'c'.repeat(64), scenarios: 1 };

async function fixture(t: any) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-review-server-'));
  const instance = createReviewServer({ root, token, gallery: () => document });
  await new Promise<void>((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => instance.server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });
  const address = instance.server.address() as { port: number };
  const origin = 'http://127.0.0.1:' + address.port;
  return { ...instance, root, origin, url: origin + instance.base + 'api/feedback' };
}
const comment = (extra = {}) => ({
  id: card.id,
  imageSha256: hash,
  decision: 'changes',
  note: 'Give the group controls more room.',
  expectedRevision: 0,
  operationId: randomUUID(),
  ...extra,
});
async function put(url: string, value: object, headers = {}) {
  return fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(value),
  });
}

test('hosted page requires its private path and refuses cross-origin comment writes', async (t) => {
  const f = await fixture(t);
  assert.equal((await fetch(f.origin)).status, 404);
  assert.equal((await fetch(f.origin + '/review/wrong/api/feedback')).status, 404);
  const page = await fetch(f.origin + f.base);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(await page.text(), /Comments save automatically/);
  assert.equal((await put(f.url, comment(), { origin: 'https://unrelated.example' })).status, 403);
  assert.deepEqual(f.store.read().entries, {});
});

test('comments survive a fresh server instance and retries after a lost response are idempotent', async (t) => {
  const f = await fixture(t);
  const value = comment();
  const first = await put(f.url, value);
  assert.equal(first.status, 200);
  assert.equal((await first.json()).entry.revision, 1);
  assert.equal((await (await put(f.url, value)).json()).entry.revision, 1);
  const restarted = createReviewServer({ root: f.root, token, gallery: () => document });
  t.after(() => restarted.server.close());
  assert.equal(restarted.store.read().entries[key].note, value.note);
  assert.equal(restarted.store.read().entries[key].revision, 1);
  const access = reviewAccess(f.root);
  assert.equal(reviewAccess(f.root).token, access.token);
});

test('simultaneous tabs cannot silently replace each other’s comments', async (t) => {
  const f = await fixture(t);
  const responses = await Promise.all([
    put(f.url, comment({ note: 'First tab' })),
    put(f.url, comment({ note: 'Other tab' })),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const conflict = await responses.find((r) => r.status === 409)!.json();
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.entry.revision, 1);
  assert.equal(f.store.read().entries[key].revision, 1);
});

test('unknown images, missing approvals and invalid/oversized comments are rejected', async (t) => {
  const f = await fixture(t);
  assert.equal((await put(f.url, comment({ imageSha256: 'd'.repeat(64) }))).status, 409);
  assert.equal((await put(f.url, comment({ id: '__proto__' }))).status, 400);
  assert.equal((await put(f.url, comment({ note: 'x'.repeat(10001) }))).status, 400);
  assert.equal((await put(f.url, comment({ note: 'x'.repeat(25000) }))).status, 413);
  document.cards.push({ ...card, id: 'TON-02', sha256: null } as any);
  t.after(() => document.cards.pop());
  assert.equal(
    (await put(f.url, comment({ id: 'TON-02', imageSha256: null, decision: 'approved' }))).status,
    400,
  );
});

test('unreadable feedback fails without replacing the stored file or claiming success', async (t) => {
  const f = await fixture(t);
  const file = path.join(f.root, 'var/visual-review/feedback.json');
  writeFileSync(file, 'do not replace corrupted evidence');
  assert.equal((await put(f.url, comment())).status, 500);
  assert.equal(readFileSync(file, 'utf8'), 'do not replace corrupted evidence');
});

function browser({ entries = {}, drafts = {}, fetcher }: any) {
  const elements: Record<string, any> = {};
  const disk = new Map([['gaute-review-drafts:test', JSON.stringify(drafts)]]);
  const context = createContext({
    __entries: entries,
    __document: document,
    crypto: { randomUUID },
    AbortSignal,
    fetch: fetcher,
    setTimeout: () => 0,
    clearTimeout: () => {},
    localStorage: {
      getItem: (k: string) => disk.get(k) || null,
      setItem: (k: string, v: string) => disk.set(k, v),
    },
    window: { addEventListener() {} },
    __elements: elements,
  });
  runInContext(
    `const D={...__document,feedbackApi:'api/feedback',reviewId:'test'};
    const saved=structuredCloneFallback(__entries);
    function structuredCloneFallback(x){return JSON.parse(JSON.stringify(x))}
    const key=c=>c.id+':'+(c.sha256||'missing');
    const decision=c=>saved[key(c)]||{decision:'unreviewed',note:''};
    const $=id=>(__elements[id]||(__elements[id]={}));
    let selected=null;function open(){}function render(){}
    ${reviewSyncScript()}
    globalThis.edit=(note)=>{saved[key(D.cards[0])]={...decision(D.cards[0]),decision:'changes',note};queueReviewSave(D.cards[0])};
    globalThis.flush=flushReviewSaves;
    globalThis.state=()=>({pending:pendingSaves.size,conflict:saveConflict,saved});
    globalThis.resolve=resolveSaveConflict;`,
    context,
  );
  return { context, disk, elements };
}

test('autosave retains a newer edit arriving during an awaited save', async (t) => {
  const f = await fixture(t);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => (release = resolve));
  let count = 0;
  const b = browser({
    fetcher: async (_: string, options: any) => {
      if (++count === 1) await barrier;
      return fetch(f.url, options);
    },
  });
  runInContext("edit('Original comment')", b.context);
  const saving = runInContext('flush()', b.context);
  runInContext("edit('Newer comment')", b.context);
  release();
  await saving;
  assert.equal(f.store.read().entries[key].note, 'Newer comment');
  assert.equal(f.store.read().entries[key].revision, 2);
  assert.equal(runInContext('state().pending', b.context), 0);
});

test('a failed save retains the draft across browser restart and then saves it', async (t) => {
  const f = await fixture(t);
  const b = browser({
    fetcher: () => Promise.reject(Error('Offline')),
  });
  runInContext("edit('Keep this after restart')", b.context);
  await runInContext('flush()', b.context);
  assert.match(b.elements['save-status'].textContent, /Not saved/);
  assert.deepEqual(f.store.read().entries, {});
  const restarted = browser({
    drafts: JSON.parse(b.disk.get('gaute-review-drafts:test')!),
    fetcher: (_: string, options: any) => fetch(f.url, options),
  });
  await runInContext('flush()', restarted.context);
  assert.equal(f.store.read().entries[key].note, 'Keep this after restart');
  assert.equal(restarted.elements['save-status'].textContent, 'All changes saved');
});

test('a restored stale draft requires an explicit choice before replacing another tab', async (t) => {
  const f = await fixture(t);
  await put(f.url, comment({ note: 'Saved on phone' }));
  const b = browser({
    entries: f.store.read().entries,
    drafts: { [key]: comment({ note: 'Old laptop draft' }) },
    fetcher: (_: string, options: any) => fetch(f.url, options),
  });
  await runInContext('flush()', b.context);
  assert.equal(f.store.read().entries[key].note, 'Saved on phone');
  assert.equal(runInContext('!!state().conflict', b.context), true);
  runInContext('resolve(true)', b.context);
  for (let i = 0; i < 30 && runInContext('state().pending', b.context); i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(f.store.read().entries[key].note, 'Old laptop draft');
  assert.equal(f.store.read().entries[key].revision, 2);
});
