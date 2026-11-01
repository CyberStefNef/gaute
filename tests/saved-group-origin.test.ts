import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { relocatePreviewGroups } from '../src/lib/saved-group-origin';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';
import { SharedQueueSync } from '../src/lib/shared-queue';
const old = 'https://old-session.trycloudflare.com',
  current = 'https://current-session.trycloudflare.com';
const config = { preview: true, current, previous: JSON.stringify([old]) };
const session = (): SharedSession => ({
  baseUrl: old,
  token: 't'.repeat(43),
  memberToken: 'm'.repeat(43),
  memberId: 'me',
  memberName: 'QA',
  installationId: 'device',
  snapshot: { revision: 5, items: [] },
  viewToken: 'view.' + 'a'.repeat(64) + '.' + 'v'.repeat(43),
  outbox: [
    { id: 'unsent', type: 'remove', itemId: 'item', eveningRevision: 3, participationRevision: 5 },
  ],
});
test('verified same-backend preview relocation keeps exact credentials, cached state and queued operations', () => {
  const original = session(),
    records = {
      [old + '#' + original.token]: {
        memberId: 'me',
        memberToken: original.memberToken,
        label: 'Crew',
      },
    };
  const next = relocatePreviewGroups(original, records, config);
  assert.equal(next.session!.baseUrl, current);
  assert.deepEqual(next.session, { ...original, baseUrl: current });
  assert.equal(next.records[current + '#' + original.token].label, 'Crew');
  assert.equal(next.records[old + '#' + original.token], undefined);
  assert.equal(original.baseUrl, old);
  assert.ok(records[old + '#' + original.token]);
});
test('preview relocation cannot rewrite production, unknown origins, malformed config or unrelated destinations', () => {
  const original = session();
  for (const settings of [
    { ...config, preview: false },
    { ...config, previous: 'broken' },
    { ...config, previous: JSON.stringify(['https://gaute.beer']) },
    { ...config, current: 'https://gaute.beer' },
  ])
    assert.equal(relocatePreviewGroups(original, {}, settings).session!.baseUrl, old);
  const production = { ...original, baseUrl: 'https://gaute.beer' };
  assert.equal(relocatePreviewGroups(production, {}, config).session!.baseUrl, production.baseUrl);
});
test('relocation preserves view-only permissions and refuses membership collisions', () => {
  const original = session();
  original.token = original.viewToken!;
  delete original.viewToken;
  delete original.memberToken;
  delete original.memberId;
  original.snapshot.access = 'view';
  original.outbox = [];
  const view = relocatePreviewGroups(
    original,
    { [old + '#' + original.token]: { memberName: 'View only' } },
    config,
  );
  assert.equal(view.session!.baseUrl, current);
  assert.equal(view.session!.snapshot.access, 'view');
  assert.equal(view.session!.memberToken, undefined);
  const editor = session();
  const collision = relocatePreviewGroups(
    editor,
    {
      [current + '#' + editor.token]: { memberId: 'someone-else', memberToken: 'other' },
      [old + '#' + editor.token]: { memberId: 'me', memberToken: editor.memberToken },
    },
    config,
  );
  assert.equal(collision.session!.baseUrl, old);
  assert.equal(collision.records[current + '#' + editor.token].memberId, 'someone-else');
  assert.equal(collision.records[old + '#' + editor.token].memberId, 'me');
});
test('StoreProvider invite getters never throw on a foreign cached editor or viewer and send no credentials', async () => {
  for (const viewer of [false, true]) {
    const original = session();
    if (viewer) {
      original.token = original.viewToken!;
      original.snapshot.access = 'view';
      original.outbox = [];
    }
    let requests = 0;
    const state = new Map<string, unknown>([['convexSession', structuredClone(original)]]);
    const sync = new SharedQueueSync(() => {}, {
      readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
      writeState: async (key, value) => {
        state.set(key, structuredClone(value));
      },
      request: async () => {
        requests++;
        throw Error('Unexpected network');
      },
      subscribe: () => {
        requests++;
        return () => {};
      },
      close: () => {},
    });
    await sync.hydrate();
    sync.setActive(true);
    await sync.sync();
    assert.doesNotThrow(() => ({
      viewShareUrl: sync.viewShareUrl,
      shareUrl: sync.shareUrl,
      savedGroups: sync.savedGroups,
    }));
    assert.equal(sync.viewShareUrl, '');
    assert.equal(sync.shareUrl, '');
    assert.equal(sync.readonly, true);
    assert.equal(requests, 0);
    assert.deepEqual(sync.session!.outbox, original.outbox);
    assert.equal(sync.session!.baseUrl, old);
    if (!viewer) assert.throws(() => sync.patch('item', { note: 'Do not publish' }), /new invite/);
    sync.setActive(false);
  }
  assert.equal(SHARED_BASE_URL, 'https://gaute.beer');
});

test('actual preview hydration repairs the approved old address before either StoreProvider invite getter runs', () => {
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
  import assert from 'node:assert/strict';
  import {SharedQueueSync} from './src/lib/shared-queue.ts';
  import {parseInvite} from './src/lib/shared-protocol.ts';
  for(const view of [false,true]) {
   const token='view.'+'a'.repeat(64)+'.'+'v'.repeat(43);
   const original={baseUrl:'${old}',token:view?token:'t'.repeat(43),viewToken:token,memberToken:'m'.repeat(43),memberId:'me',memberName:'QA',installationId:'device',snapshot:{revision:5,items:[],...(view?{access:'view'}:{})},outbox:view?[]:[{id:'pending',type:'remove',itemId:'stop',eveningRevision:3,participationRevision:5}]};
   const state=new Map([['convexSession',structuredClone(original)]]);
   const sync=new SharedQueueSync(()=>{}, {readState:async key=>structuredClone(state.get(key)??null),writeState:async(key,value)=>{state.set(key,structuredClone(value));},request:async()=>{throw Error('No network during recovery');},subscribe:()=>{throw Error('No subscription during hydration');},close:()=>{}});
   await sync.hydrate();
   assert.equal(sync.session.baseUrl,'${current}');assert.equal(sync.readonly,view);
   assert.equal(sync.viewShareUrl,'${current}/join#view='+token);
   assert.ok(sync.shareUrl.startsWith('${current}/join#'));
   assert.deepEqual(sync.session.outbox,original.outbox);
   assert.equal(state.get('convexSession').baseUrl,'${current}');
   if(view)assert.equal(sync.session.memberToken,undefined);
   assert.throws(()=>parseInvite('${old}/join#view='+token),/unsupported/);
  }
 `,
    ],
    {
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        EXPO_PUBLIC_PREVIEW: '1',
        EXPO_PUBLIC_CONVEX_URL: current,
        EXPO_PUBLIC_PREVIEW_PREVIOUS_ORIGINS: JSON.stringify([old]),
      },
    },
  );
  assert.equal(child.status, 0, child.stderr);
});

test('an origin history containing the current address never removes existing saved groups', () => {
  const active = { ...session(), baseUrl: current };
  const records = {
    [current + '#' + active.token]: {
      memberId: 'me',
      memberToken: active.memberToken,
      label: 'Current crew',
    },
    [current + '#' + 'z'.repeat(43)]: {
      memberId: 'friend',
      memberToken: 'other',
      label: 'Other crew',
    },
  };
  const restored = relocatePreviewGroups(active, records, {
    ...config,
    previous: JSON.stringify([old, current]),
  });
  assert.equal(restored.session, active);
  assert.deepEqual(restored.records, records);
});
