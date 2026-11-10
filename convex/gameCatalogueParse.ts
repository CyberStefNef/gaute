import { GAME_LIMITS } from './gameLimits';
import { iconProblem } from '@gaute/games-sdk/icon';
import type { Doc } from './_generated/dataModel';

// Validates a catalogue that gameCatalogue.sync fetched and verified. The checks
// repeat the publishing checks, so a malformed entry is rejected even when it is
// correctly signed. Pure, so the Node action and the import share it.

const MODES = ['phones', 'pass', 'shared'] as const;
const LIMITS = {
  logic: GAME_LIMITS.logicBytes,
  client: GAME_LIMITS.clientBytes,
  players: GAME_LIMITS.maxPlayers,
};
const bytes = (value: string) => new TextEncoder().encode(value).length;

export type CatalogueGame = Omit<Doc<'gameBundles'>, '_id' | '_creationTime'> & {
  logic: string;
  client: { script: string; style: string };
};

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const steps = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= 6 &&
  value.every((step) => text(step, 140));

/** Parses catalogue JSON into games, or throws with the first problem found. */
export function parseCatalogue(json: string): { commit: string; games: CatalogueGame[] } {
  const data = JSON.parse(json) as unknown;
  if (!record(data) || data.format !== 1 || !Array.isArray(data.games))
    throw Error('Unsupported catalogue format.');
  const slugs = new Set<string>();
  const games = data.games.map((raw: unknown, index): CatalogueGame => {
    const fail = (reason: string) => Error(`Catalogue entry ${index}: ${reason}`);
    if (!record(raw)) throw fail('not an object');
    const { slug, name, description, players, modes, howToPlay, icon, translations, hash } = raw;
    const { logic, client } = raw;
    if (typeof slug !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(slug) || slugs.has(slug))
      throw fail('invalid or duplicate slug');
    slugs.add(slug);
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
    if (!steps(howToPlay)) throw fail('invalid howToPlay');
    const unsafe = iconProblem(icon);
    if (unsafe) throw fail(`icon ${unsafe}`);
    const names: Record<string, { name: string; description: string; howToPlay: string[] }> = {};
    for (const [locale, entry] of Object.entries(record(translations) ? translations : {})) {
      if (
        !/^[a-z]{2}$/.test(locale) ||
        !record(entry) ||
        !text(entry.name, 40) ||
        !text(entry.description, 200) ||
        !steps(entry.howToPlay) ||
        entry.howToPlay.length !== howToPlay.length
      )
        throw fail('invalid translation');
      names[locale] = {
        name: entry.name,
        description: entry.description,
        howToPlay: entry.howToPlay,
      };
    }
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) throw fail('invalid hash');
    if (typeof logic !== 'string' || !logic || bytes(logic) > LIMITS.logic)
      throw fail('invalid logic');
    if (
      !record(client) ||
      typeof client.script !== 'string' ||
      typeof client.style !== 'string' ||
      bytes(client.script + client.style) > LIMITS.client
    )
      throw fail('invalid client');
    if (bytes(logic + client.script + client.style) > GAME_LIMITS.codeBytes)
      throw fail('combined code exceeds its size limit');
    return {
      slug,
      name,
      description,
      players: { min: players.min as number, max: players.max as number },
      modes: modes as CatalogueGame['modes'],
      howToPlay,
      icon: icon as string,
      translations: names,
      hash,
      ...(client.script.includes('__GAUTE_SCENE3D_V1__') ? { requiresScene3d: true } : {}),
      logic,
      client: { script: client.script, style: client.style },
    };
  });
  return { commit: typeof data.commit === 'string' ? data.commit : '', games };
}
