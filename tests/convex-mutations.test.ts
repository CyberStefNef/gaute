import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { SharedQueue } from '../convex/model';
import type { MutationCtx } from '../convex/_generated/server';

test('notification acknowledgement reads members once and leaves unrelated collections out of the mutation', async () => {
  const { queue, t } = database();
  const group = await queue.create('Before');
  const reads: string[] = [];
  const result = await t.run(async (ctx) => {
    const db = new Proxy(ctx.db, {
      get(target, key) {
        if (key === 'query')
          return (table: string) => {
            reads.push(table);
            return target.query(table as 'members');
          };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return new SharedQueue({ ...ctx, db } as MutationCtx).notifications(
      group.token,
      { action: 'read', revision: 0 },
      group,
    );
  });
  assert.equal(typeof result.revision, 'number');
  assert.deepEqual(reads, ['groups', 'members', 'personGroupLinks']);
  const current = await queue.get(group.token, group);
  assert.equal(current.metadata.members[0].name, 'Before');
});
