import { defineTable, paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
export const privacyLedgerEntry = v.object({
  key: v.string(),
  kind: v.union(
    v.literal('delete'),
    v.literal('merge'),
    v.literal('ghost'),
    v.literal('visit'),
    v.literal('block'),
    v.literal('friend-remove'),
    v.literal('community-withdraw'),
    v.literal('event-leave'),
    v.literal('event-response-private'),
    v.literal('event-place-withdraw'),
    v.literal('event-cancel'),
    v.literal('session-revoke'),
    v.literal('handoff'),
    v.literal('calendar-disconnect'),
    v.literal('mute'),
  ),
  ownerId: v.id('people'),
  otherId: v.optional(v.id('people')),
  operationId: v.optional(v.string()),
  recordId: v.optional(v.string()),
  remove: v.optional(v.boolean()),
  eventAt: v.optional(v.number()),
  timeZone: v.optional(v.string()),
  mode: v.optional(v.union(v.literal('tonight'), v.literal('indefinite'))),
  authUserId: v.optional(v.string()),
  sessionId: v.optional(v.string()),
  targetSessionId: v.optional(v.string()),
  handoffMode: v.optional(v.union(v.literal('transfer'), v.literal('sync'))),
  createdAt: v.number(),
});
export const privacyLedgerTables = {
  dataMaintenance: defineTable({
    key: v.literal('social'),
    active: v.boolean(),
    startedAt: v.number(),
    fenceId: v.string(),
  }).index('key', ['key']),
  privacyLedger: defineTable(privacyLedgerEntry)
    .index('key', ['key'])
    .index('time', ['createdAt'])
    .index('owner', ['ownerId']),
};
export type PrivacyLedgerInput = {
  kind:
    | 'delete'
    | 'merge'
    | 'ghost'
    | 'visit'
    | 'block'
    | 'friend-remove'
    | 'community-withdraw'
    | 'event-leave'
    | 'event-response-private'
    | 'event-place-withdraw'
    | 'event-cancel'
    | 'session-revoke'
    | 'handoff'
    | 'calendar-disconnect'
    | 'mute';
  ownerId: Id<'people'>;
  otherId?: Id<'people'>;
  operationId?: string;
  recordId?: string;
  remove?: boolean;
  eventAt?: number;
  timeZone?: string;
  mode?: 'tonight' | 'indefinite';
  authUserId?: string;
  sessionId?: string;
  targetSessionId?: string;
  handoffMode?: 'transfer' | 'sync';
};
export async function appendPrivacyLedger(ctx: MutationCtx, input: PrivacyLedgerInput) {
  const canonical = JSON.stringify(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)));
  const key = [
    ...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical))),
  ]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');
  if (
    !(await ctx.db
      .query('privacyLedger')
      .withIndex('key', (q) => q.eq('key', key))
      .unique())
  )
    await ctx.db.insert('privacyLedger', { ...input, key, createdAt: Date.now() });
  return key;
}
// Administrative streaming export only. No public function exposes other
// owners, operation IDs or restore material to an application client.
export const page = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    if (paginationOpts.numItems < 1 || paginationOpts.numItems > 100)
      throw Error('Read at most 100 privacy records.');
    return ctx.db.query('privacyLedger').withIndex('time').order('asc').paginate(paginationOpts);
  },
});

export async function assertRestoreAccess(ctx: Pick<QueryCtx, 'db'>) {
  const fence = await ctx.db
    .query('dataMaintenance')
    .withIndex('key', (q) => q.eq('key', 'social'))
    .unique();
  if (process.env.GAUTE_RESTORE_MODE === '1' || fence?.active)
    throw Error('Private data restoration is in progress.');
}
export const fence = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE !== '1')
      throw Error('Set the external restore fence before opening maintenance.');
    const old = await ctx.db
      .query('dataMaintenance')
      .withIndex('key', (q) => q.eq('key', 'social'))
      .unique();
    if (old?.active) return { startedAt: old.startedAt, fenceId: old.fenceId };
    const value = {
      key: 'social' as const,
      active: true,
      startedAt: Date.now(),
      fenceId: crypto.randomUUID(),
    };
    if (old) await ctx.db.patch(old._id, value);
    else await ctx.db.insert('dataMaintenance', value);
    return { startedAt: value.startedAt, fenceId: value.fenceId };
  },
});

// Administrative CLI calls this only after comparing every restored root and
// auth-component table against the authenticated current checkpoint. The
// external environment fence remains closed until the operator's final step.
export const admit = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE !== '1')
      throw Error('The external restore fence is required.');
    const fence = await ctx.db
      .query('dataMaintenance')
      .withIndex('key', (q) => q.eq('key', 'social'))
      .unique();
    if (!fence?.active) throw Error('An active maintenance fence is required.');
    await ctx.db.patch(fence._id, { active: false });
  },
});
