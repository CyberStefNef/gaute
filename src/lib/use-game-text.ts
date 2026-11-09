import { useTranslation } from './language';
import type { CatalogueGame } from './games';

/** A game's name, description and how-to-play steps in the app language. */
export function useGameText() {
  const { language } = useTranslation();
  return (game: CatalogueGame) => game.translations[language] ?? game;
}
