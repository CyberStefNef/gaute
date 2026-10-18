import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SharedQueue, validOperation } from '../server/queue/queue';
import { SQLiteDatabase } from '../server/hosted/sqlite';
import {
  applyOperations,
  parseInvite,
  SHARED_BASE_URL,
  visibleItems,
  type QueueOperation,
  type SharedItem,
} from '../src/lib/shared-protocol';
const item: SharedItem = {
  id: 'beer-1',
  venueId: 'venue-1',
  venue: 'Test bar',
  beer: 'Test pils',
  price: 59,
  ml: 500,
  done: false,
  note: '',
  condition: 'Regular menu price',
  source: 'https://example.org',
  addedAt: '2026-10-16',
  rank: 0,
};
const add: QueueOperation = { id: 'device-a-1', type: 'add', itemId: item.id, item };
test('capability queues merge independent field edits, deduplicate retries and preserve removals', async () => {
  const db = new SQLiteDatabase(':memory:'),
    q = new SharedQueue(db);
  try {
    const created = await q.create();
    assert.match(created.token, /^[\w-]{43}$/);
    await assert.rejects(() => q.get('wrong-token'));
    await q.apply(created.token, [add]);
    const a: QueueOperation = {
        id: 'device-a-2',
        type: 'patch',
        itemId: item.id,
        patch: { done: true },
      },
      b: QueueOperation = {
        id: 'device-b-1',
        type: 'patch',
        itemId: item.id,
        patch: { note: 'Meet outside' },
      };
    await q.apply(created.token, [a]);
    const merged = await q.apply(created.token, [b])!;
    assert.equal(merged.items[0].done, true);
    assert.equal(merged.items[0].note, 'Meet outside');
    assert.equal((await q.apply(created.token, [a])).revision, merged.revision);
    await q.apply(created.token, [{ id: 'device-b-2', type: 'remove', itemId: item.id }]);
    const stale = await q.apply(created.token, [
      { id: 'device-a-3', type: 'patch', itemId: item.id, patch: { note: 'Late edit' } },
      { ...add, id: 'retry-different-operation-id' },
    ])!;
    assert.equal(visibleItems({ revision: stale.revision, items: stale.items }).length, 0);
    assert.equal(stale.items[0].deleted, true);
    assert.ok(
      !JSON.stringify(db.sqlite.prepare('SELECT * FROM shared_queues').all()).includes(
        created.token,
      ),
    );
  } finally {
    db.close();
  }
});
test('invalid fields and oversized notes are rejected atomically', async () => {
  const db = new SQLiteDatabase(':memory:'),
    q = new SharedQueue(db);
  try {
    const { token } = await q.create();
    await q.apply(token, [add]);
    assert.equal(
      validOperation({ id: 'x', itemId: item.id, type: 'patch', patch: { price: 1 } }),
      false,
    );
    assert.equal(
      validOperation({
        id: 'x',
        itemId: item.id,
        type: 'patch',
        patch: { note: 'x'.repeat(2001) },
      }),
      false,
    );
    await assert.rejects(() =>
      q.apply(token, [
        { id: 'a', type: 'patch', itemId: item.id, patch: { done: true } },
        { id: 'bad', itemId: item.id, type: 'patch', patch: { note: 'x'.repeat(2001) } },
      ]),
    );
    assert.equal((await q.get(token)).items[0].done, false);
  } finally {
    db.close();
  }
});
test('offline operations are applied over remote fields without replacing the full queue', () => {
  const remote = { revision: 1, items: [{ ...item, done: true }] };
  const local = applyOperations(remote, [
    { id: 'offline', itemId: item.id, type: 'patch', patch: { note: 'Saved offline' } },
  ]);
  assert.equal(local.items[0].done, true);
  assert.equal(local.items[0].note, 'Saved offline');
  assert.equal(
    parseInvite(SHARED_BASE_URL + '/join#session=' + 'a'.repeat(43)).token,
    'a'.repeat(43),
  );
  assert.throws(() => parseInvite('https://evil.example/join#session=' + 'a'.repeat(43)));
  assert.throws(() => parseInvite('incomplete'));
});

test('invite parsing accepts only Gaute HTTPS and current native scheme', () => {
  const token = 'a'.repeat(43);
  assert.equal(SHARED_BASE_URL, 'https://gaute.beer');
  assert.throws(() =>
    parseInvite('https://gautesbeercorner.stef-mue02.chatgpt.site/join#session=' + token),
  );
  assert.deepEqual(parseInvite(token), { token, baseUrl: SHARED_BASE_URL });
  assert.deepEqual(parseInvite(SHARED_BASE_URL + '/join#session=' + token), {
    token,
    baseUrl: SHARED_BASE_URL,
  });
  assert.throws(() =>
    parseInvite('https://stef-laptop.tail2c84a9.ts.net:10000/join#session=' + token),
  );
  assert.deepEqual(parseInvite('gaute://join?session=' + token), {
    token,
    baseUrl: SHARED_BASE_URL,
  });
  assert.throws(() => parseInvite('https://example.convex.site/join#session=' + token));
  assert.throws(() => parseInvite('gautesbeercorner://join?session=' + token));
  assert.throws(() =>
    parseInvite(
      'https://gautesbeercorner.stef-mue02.chatgpt.site.evil.example/join#session=' + token,
    ),
  );
  assert.throws(() =>
    parseInvite('http://gautesbeercorner.stef-mue02.chatgpt.site/join#session=' + token),
  );
});

test('view invitations accept only the distinct view capability and trusted origins', () => {
  const viewer = 'view.' + 'b'.repeat(64) + '.' + 'v'.repeat(43);
  assert.deepEqual(parseInvite(viewer), { token: viewer, baseUrl: SHARED_BASE_URL });
  assert.deepEqual(parseInvite(SHARED_BASE_URL + '/join#view=' + viewer + '&route=one'), {
    token: viewer,
    baseUrl: SHARED_BASE_URL,
  });
  assert.deepEqual(parseInvite('gaute://join?view=' + viewer), {
    token: viewer,
    baseUrl: SHARED_BASE_URL,
  });
  assert.throws(() => parseInvite('https://evil.example/join#view=' + viewer));
  assert.throws(() => parseInvite(SHARED_BASE_URL + '/join#view=' + 't'.repeat(43)));
  assert.throws(() => parseInvite(SHARED_BASE_URL + '/join#view=&session=' + 't'.repeat(43)));
  assert.throws(() => parseInvite(viewer.replace('b'.repeat(64), 'B'.repeat(64))));
});
