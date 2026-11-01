import { v, convexToJson, getDocumentSize } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { SharedQueue } from './model';
import { internal } from './_generated/api';
import * as validation from 'valibot';
import { repairStoredItem, storedRouteSchema } from './validation';
import { hasGpsRouteEndpoint } from '../src/lib/route-privacy';

// Operator-only dashboard/CLI functions. Never expose these as public mutations.
export const pending = internalQuery({
  args: {},
  handler: (ctx) =>
    ctx.db
      .query('contentReports')
      .withIndex('status', (q) => q.eq('status', 'open'))
      .order('asc')
      .take(100),
});
export const resolve = internalMutation({
  args: {
    reportId: v.id('contentReports'),
    resolution: v.union(v.literal('dismiss'), v.literal('remove'), v.literal('suspend')),
  },
  handler: (ctx, { reportId, resolution }) =>
    new SharedQueue(ctx).resolveReport(reportId, resolution),
});
export const expire = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const reports = await ctx.db
      .query('contentReports')
      .withIndex('resolved', (q) =>
        q.eq('status', 'resolved').lt('resolvedAt', Date.now() - 90 * 86400000),
      )
      .take(100);
    for (const report of reports) await ctx.db.delete(report._id);
    if (reports.length === 100) await ctx.scheduler.runAfter(0, internal.moderation.expire, {});
    return reports.length;
  },
});

// One bounded record per transaction recovers groups whose full snapshot cannot load.
export const repairSharedRecords = internalMutation({
  args: {
    table: v.union(v.literal('items'), v.literal('routes')),
    cursor: v.union(v.string(), v.null()),
    groupId: v.optional(v.id('groups')),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { table, cursor, groupId, dryRun = false }) => {
    const query = groupId
      ? ctx.db.query(table).withIndex('groupKey', (q) => q.eq('groupId', groupId))
      : ctx.db.query(table);
    const page = await query.paginate({
      numItems: 1,
      cursor,
      maximumRowsRead: 1,
      maximumBytesRead: 1024 * 1024,
    });
    let repaired = 0,
      removed = 0,
      bytesRead = 0;
    for (const row of page.page) {
      bytesRead += getDocumentSize(row);
      const group = await ctx.db.get(row.groupId);
      if (group) bytesRead += getDocumentSize(group);
      let value:
        | ReturnType<typeof repairStoredItem>
        | validation.InferOutput<typeof storedRouteSchema> = null;
      if (row.value?.id === row.key) {
        if (table === 'items') value = repairStoredItem(row.value);
        else {
          const route = validation.safeParse(storedRouteSchema, row.value);
          if (route.success && !hasGpsRouteEndpoint(route.output.plan)) value = route.output;
        }
      }
      if (!group) value = null;
      const changed =
        value === null ||
        JSON.stringify(convexToJson(row.value)) !== JSON.stringify(convexToJson(value));
      if (!changed) continue;
      if (value === null) removed++;
      else repaired++;
      if (!dryRun) {
        if (value === null) await ctx.db.delete(row._id);
        else await ctx.db.patch(row._id, { value });
        if (group)
          await ctx.db.patch(group._id, {
            revision: group.revision + 1,
            updatedAt: new Date().toISOString(),
          });
      }
    }
    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      scanned: page.page.length,
      repaired,
      removed,
      bytesRead,
    };
  },
});
