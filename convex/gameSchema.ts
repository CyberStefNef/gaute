import { defineTable } from 'convex/server';
import { v } from 'convex/values';

const mode = v.union(v.literal('phones'), v.literal('pass'), v.literal('shared'));

export const gameTables = {
  // Published games, imported from the signed catalogue of
  // github.com/CyberStefNef/gaute-games (see gameCatalogue.ts). Metadata and
  // code are separate so listing games never loads their code. A version is
  // identified only by `hash`, the digest of its code.
  gameBundles: defineTable({
    slug: v.string(),
    name: v.string(),
    description: v.string(),
    players: v.object({ min: v.number(), max: v.number() }),
    modes: v.array(mode),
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
  }).index('slug', ['slug']),
  gameBundleCode: defineTable({
    slug: v.string(),
    hash: v.string(),
    logic: v.string(),
    client: v.object({ script: v.string(), style: v.string() }),
  }).index('slug', ['slug']),
  // The last imported catalogue: its SHA-256 digest, source commit and the block
  // list it was imported under (a changed list re-imports the same catalogue).
  gameCatalogue: defineTable({
    digest: v.string(),
    commit: v.string(),
    blocked: v.optional(v.string()),
    changedAt: v.number(),
    checkedAt: v.number(),
  }),
  // Hard failures (time or memory limits that end the whole mutation) of one game
  // version. Repeated failures suspend that version until a new one is published.
  gameFailures: defineTable({
    slug: v.string(),
    hash: v.string(),
    failedAt: v.array(v.number()),
    suspendedAt: v.optional(v.number()),
  }).index('slug', ['slug']),
  // Game sessions belong to one evening of one group. They hold pseudonymous member
  // IDs and session handles only; display names are resolved when read. Finished and
  // idle sessions are deleted (see games.sweep), and a member's data deletion removes
  // every session they played in.
  gameSessions: defineTable({
    groupId: v.id('groups'),
    eveningRevision: v.number(),
    game: v.string(),
    bundleHash: v.string(),
    locale: v.string(),
    status: v.union(v.literal('lobby'), v.literal('playing'), v.literal('ended')),
    hostMemberId: v.string(),
    players: v.array(
      v.object({
        memberId: v.string(),
        handle: v.string(),
        left: v.boolean(),
        windowStart: v.number(),
        windowCount: v.number(),
      }),
    ),
    seed: v.number(),
    // Authoritative state. Never returned to clients; they read gameViews.
    state: v.optional(v.string()),
    // Prompt IDs only, scoped to this group evening and copied into its next game.
    contentHistory: v.optional(v.record(v.string(), v.array(v.string()))),
    version: v.number(),
    result: v.optional(v.string()),
    endedReason: v.optional(
      v.union(
        v.literal('finished'),
        v.literal('host'),
        v.literal('players'),
        v.literal('updated'),
        v.literal('removed'),
        v.literal('failed'),
      ),
    ),
    updatedAt: v.number(),
  })
    .index('group', ['groupId', 'updatedAt'])
    .index('game', ['game', 'status'])
    .index('status', ['status', 'updatedAt'])
    .index('updated', ['updatedAt']),
  gameViews: defineTable({
    sessionId: v.id('gameSessions'),
    handle: v.string(),
    version: v.number(),
    view: v.string(),
  }).index('session', ['sessionId', 'handle']),
};
