import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';

// Stores the catalogue that gameCatalogue.sync fetched, verified and parsed.

/** Slugs withheld in an emergency, without waiting for a catalogue change. */
export const blockedGames = () =>
  new Set(
    (process.env.GAUTE_GAMES_BLOCKED ?? '')
      .split(',')
      .map((slug) => slug.trim())
      .filter(Boolean),
  );

export const state = internalQuery({
  args: {},
  handler: async (ctx) => ctx.db.query('gameCatalogue').first(),
});

export const checked = internalMutation({
  args: {},
  handler: async (ctx) => {
    const current = await ctx.db.query('gameCatalogue').first();
    if (current) await ctx.db.patch(current._id, { checkedAt: Date.now() });
  },
});

const gameValidator = v.object({
  slug: v.string(),
  version: v.number(),
  name: v.string(),
  description: v.string(),
  players: v.object({ min: v.number(), max: v.number() }),
  modes: v.array(v.union(v.literal('phones'), v.literal('pass'), v.literal('shared'))),
  translations: v.record(v.string(), v.object({ name: v.string(), description: v.string() })),
  hash: v.string(),
  logic: v.string(),
  client: v.object({ script: v.string(), style: v.string() }),
});

/** Adds or replaces one game. Called once per game so no call carries the whole catalogue. */
export const importGame = internalMutation({
  args: { game: gameValidator },
  handler: async (ctx, { game }) => {
    if (blockedGames().has(game.slug)) return;
    const { logic, client, ...meta } = game;
    const existing = await ctx.db
      .query('gameBundles')
      .withIndex('slug', (q) => q.eq('slug', game.slug))
      .unique();
    // Metadata (name, description, players, modes) can change without new code.
    if (!existing) await ctx.db.insert('gameBundles', meta);
    else {
      const { _id, _creationTime, ...stored } = existing;
      if (JSON.stringify(stored) !== JSON.stringify(meta)) await ctx.db.replace(_id, meta);
    }
    // Code is replaced only for a new version; sessions pinned to the old hash end.
    if (existing?.hash === game.hash) return;
    const code = await ctx.db
      .query('gameBundleCode')
      .withIndex('slug', (q) => q.eq('slug', game.slug))
      .unique();
    const row = { slug: game.slug, hash: game.hash, logic, client };
    if (code) await ctx.db.replace(code._id, row);
    else await ctx.db.insert('gameBundleCode', row);
  },
});

/**
 * Removes games that are no longer published (or are blocked) and records the
 * catalogue. Running sessions of a removed or changed game end at their next action.
 */
export const finish = internalMutation({
  args: { digest: v.string(), commit: v.string(), slugs: v.array(v.string()) },
  handler: async (ctx, { digest, commit, slugs }) => {
    const keep = new Set(slugs);
    const blocked = blockedGames();
    for (const table of ['gameBundles', 'gameBundleCode'] as const)
      for (const row of await ctx.db.query(table).collect())
        if (!keep.has(row.slug) || blocked.has(row.slug)) await ctx.db.delete(row._id);
    const now = Date.now();
    const current = await ctx.db.query('gameCatalogue').first();
    if (current)
      await ctx.db.replace(current._id, { digest, commit, changedAt: now, checkedAt: now });
    else await ctx.db.insert('gameCatalogue', { digest, commit, changedAt: now, checkedAt: now });
  },
});
