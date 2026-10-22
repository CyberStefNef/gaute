import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';

test('shared plans accept a server-published city without a Convex code city-list update', async () => {
  const { queue, close } = database();
  try {
    const group = await queue.create('New city');
    const item = {
      id: 'new-city-beer',
      venueId: 'helsingborg-pub',
      city: 'helsingborg',
      currency: 'SEK',
      venue: 'Published pub',
      beer: 'Pils',
      price: 59,
      ml: 500,
      done: false,
      note: '',
      condition: 'Regular menu price',
      addedAt: '2026-10-22',
      rank: 0,
    };
    await queue.apply(group.token, [{ id: 'add', itemId: item.id, type: 'add', item }], group);
    const snapshot = await queue.get(group.token, group);
    assert.equal(snapshot.items[0].city, 'helsingborg');
    assert.equal(snapshot.items[0].currency, 'SEK');
    for (const city of ['__proto__', 'Uppercase', 'unknown/city', 'overview'])
      await assert.rejects(
        queue.apply(
          group.token,
          [{ id: 'invalid-' + city, itemId: item.id, type: 'add', item: { ...item, city } }],
          group,
        ),
      );
  } finally {
    close();
  }
});
