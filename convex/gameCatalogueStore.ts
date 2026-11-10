import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { blockedGames, blockedList, endGameSessions } from './gameModel';

// Stores the catalogue that gameCatalogue.sync fetched, verified and parsed.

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
  name: v.string(),
  description: v.string(),
  players: v.object({ min: v.number(), max: v.number() }),
  modes: v.array(v.union(v.literal('phones'), v.literal('pass'), v.literal('shared'))),
  /** Short steps for the game's page. */
  howToPlay: v.array(v.string()),
  /** A square SVG checked by @gaute/games-sdk/icon. */
  icon: v.string(),
  translations: v.record(
    v.string(),
    v.object({ name: v.string(), description: v.string(), howToPlay: v.array(v.string()) }),
  ),
  hash: v.string(),
  requiresScene3d: v.optional(v.boolean()),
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
    const code = await ctx.db
      .query('gameBundleCode')
      .withIndex('slug', (q) => q.eq('slug', game.slug))
      .unique();
    if (code?.hash === game.hash) return;
    // A new version replaces the code; games running the old one end now.
    const row = { slug: game.slug, hash: game.hash, logic, client };
    if (code) await ctx.db.replace(code._id, row);
    else await ctx.db.insert('gameBundleCode', row);
    await endGameSessions(ctx, game.slug, 'updated', game.hash);
  },
});

/**
 * Removes games that are no longer published (or are blocked), ends their
 * sessions, and records the catalogue with the block list it was imported under.
 */
export const finish = internalMutation({
  args: { digest: v.string(), commit: v.string(), slugs: v.array(v.string()) },
  handler: async (ctx, { digest, commit, slugs }) => {
    const keep = new Set(slugs);
    const blocked = blockedGames();
    const removed = new Set<string>();
    for (const table of ['gameBundles', 'gameBundleCode'] as const)
      for (const row of await ctx.db.query(table).collect())
        if (!keep.has(row.slug) || blocked.has(row.slug)) {
          await ctx.db.delete(row._id);
          removed.add(row.slug);
        }
    for (const slug of removed) await endGameSessions(ctx, slug, 'removed');
    const now = Date.now();
    const record = { digest, commit, blocked: blockedList(), changedAt: now, checkedAt: now };
    const current = await ctx.db.query('gameCatalogue').first();
    if (current) await ctx.db.replace(current._id, record);
    else await ctx.db.insert('gameCatalogue', record);
  },
});
