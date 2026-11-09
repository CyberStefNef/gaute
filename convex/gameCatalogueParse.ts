import type { Doc } from './_generated/dataModel';

// Validates a catalogue that gameCatalogue.sync fetched and verified. The checks
// repeat the publishing checks, so a malformed entry is rejected even when it is
// correctly signed. Pure, so the Node action and the import share it.

const MODES = ['phones', 'pass', 'shared'] as const;
const LIMITS = { logic: 256 * 1024, client: 512 * 1024, players: 16 };

export type CatalogueGame = Omit<Doc<'gameBundles'>, '_id' | '_creationTime'> & {
  logic: string;
  client: { script: string; style: string };
};

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Parses catalogue JSON into games, or throws with the first problem found. */
export function parseCatalogue(json: string): { commit: string; games: CatalogueGame[] } {
  const data = JSON.parse(json) as unknown;
  if (!record(data) || data.format !== 1 || !Array.isArray(data.games))
    throw Error('Unsupported catalogue format.');
  const slugs = new Set<string>();
  const games = data.games.map((raw: unknown, index): CatalogueGame => {
    const fail = (reason: string) => Error(`Catalogue entry ${index}: ${reason}`);
    if (!record(raw)) throw fail('not an object');
    const { slug, version, name, description, players, modes, translations, hash, logic, client } =
      raw;
    if (typeof slug !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(slug) || slugs.has(slug))
      throw fail('invalid or duplicate slug');
    slugs.add(slug);
    if (!Number.isSafeInteger(version) || (version as number) < 1) throw fail('invalid version');
    if (!text(name, 40) || !text(description, 200)) throw fail('invalid name or description');
    if (
      !record(players) ||
      !Number.isSafeInteger(players.min) ||
      !Number.isSafeInteger(players.max) ||
      (players.min as number) < 2 ||
      (players.max as number) < (players.min as number) ||
      (players.max as number) > LIMITS.players
    )
      throw fail('invalid player range');
    if (
      !Array.isArray(modes) ||
      !modes.length ||
      modes.some((mode) => !MODES.includes(mode as (typeof MODES)[number]))
    )
      throw fail('invalid modes');
    const names: Record<string, { name: string; description: string }> = {};
    for (const [locale, entry] of Object.entries(record(translations) ? translations : {})) {
      if (
        !/^[a-z]{2}$/.test(locale) ||
        !record(entry) ||
        !text(entry.name, 40) ||
        !text(entry.description, 200)
      )
        throw fail('invalid translation');
      names[locale] = { name: entry.name, description: entry.description };
    }
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) throw fail('invalid hash');
    if (typeof logic !== 'string' || !logic || logic.length > LIMITS.logic)
      throw fail('invalid logic');
    if (
      !record(client) ||
      typeof client.script !== 'string' ||
      typeof client.style !== 'string' ||
      client.script.length + client.style.length > LIMITS.client
    )
      throw fail('invalid client');
    return {
      slug,
      version: version as number,
      name,
      description,
      players: { min: players.min as number, max: players.max as number },
      modes: modes as CatalogueGame['modes'],
      translations: names,
      hash,
      logic,
      client: { script: client.script, style: client.style },
    };
  });
  return { commit: typeof data.commit === 'string' ? data.commit : '', games };
}
