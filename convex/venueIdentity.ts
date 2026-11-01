import type { QueryCtx } from './_generated/server';
export async function venueById(ctx: Pick<QueryCtx, 'db'>, id: string) {
  const seen = new Set<string>();
  for (;;) {
    if (seen.has(id) || seen.size >= 16) throw Error('Venue ID corrections need catalogue review.');
    seen.add(id);
    const row = await ctx.db
      .query('venues')
      .withIndex('key', (q) => q.eq('key', id))
      .unique();
    if (!row?.canonicalKey) return row;
    id = row.canonicalKey;
  }
}
