'use node';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { internalAction } from './_generated/server';
import { internal } from './_generated/api';
import { parseCatalogue } from './gameCatalogueParse';
import { blockedList } from './gameModel';

// Games are published by github.com/CyberStefNef/gaute-games: pull requests are
// checked and reviewed there, and CI signs the merged catalogue with a key held
// only in that repository's secrets. Gaute imports a catalogue only when its
// Ed25519 signature verifies against this public key, so neither GitHub Pages
// nor anything between can substitute game code.
export const CATALOGUE_URL = 'https://cyberstefnef.github.io/gaute-games/catalogue.json';
export const CATALOGUE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAVOshDTh8EhBQeUxx09tFsk9F+c3xkNpWpp+RQ9/mXgM=';
const MAX_BYTES = 16 * 1024 * 1024;

/** Whether `signature` (base64) is a valid signature of `body` by the catalogue key. */
export function verifyCatalogue(body: Buffer, signature: string, publicKey = CATALOGUE_PUBLIC_KEY) {
  const key = createPublicKey({
    key: Buffer.from(publicKey, 'base64'),
    format: 'der',
    type: 'spki',
  });
  try {
    return verify(null, body, key, Buffer.from(signature.trim(), 'base64'));
  } catch {
    return false;
  }
}

async function download(url: string) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw Error(`${url}: HTTP ${response.status}`);
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_BYTES) throw Error(`${url} is too large.`);
  return body;
}

/** Fetches, verifies and imports the published catalogue (cron, every 10 minutes). */
export const sync = internalAction({
  args: {},
  handler: async (ctx) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return { imported: false, reason: 'restore' };
    const url = process.env.GAUTE_GAMES_CATALOGUE_URL || CATALOGUE_URL;
    const [body, signature] = await Promise.all([download(url), download(url + '.sig')]);
    if (!verifyCatalogue(body, signature.toString('utf8')))
      throw Error('The games catalogue signature does not verify; nothing was imported.');
    const digest = createHash('sha256').update(body).digest('hex');
    const current = await ctx.runQuery(internal.gameCatalogueStore.state, {});
    // The same catalogue is imported again when the block list changed, so a block
    // or an unblock takes effect without a new publication.
    if (current?.digest === digest && current.blocked === blockedList()) {
      await ctx.runMutation(internal.gameCatalogueStore.checked, {});
      return { imported: false, reason: 'unchanged' };
    }
    const { commit, games } = parseCatalogue(body.toString('utf8'));
    for (const game of games)
      await ctx.runMutation(internal.gameCatalogueStore.importGame, { game });
    await ctx.runMutation(internal.gameCatalogueStore.finish, {
      digest,
      commit,
      slugs: games.map((game) => game.slug),
    });
    return { imported: true, commit, games: games.length };
  },
});
