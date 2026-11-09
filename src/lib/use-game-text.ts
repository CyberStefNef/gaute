import { useTranslation } from './language';
import type { CatalogueGame } from './games';

/** A game's name and description in the app language. */
export function useGameText() {
  const { language } = useTranslation();
  return (game: CatalogueGame) => game.translations[language] ?? game;
}
