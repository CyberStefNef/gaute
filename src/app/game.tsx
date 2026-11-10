import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import CircleAlert from 'lucide-react-native/icons/circle-alert';
import Smartphone from 'lucide-react-native/icons/smartphone';
import Users from 'lucide-react-native/icons/users';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FieldStatus } from '@/components/ui/field-status';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { gameError } from '@/components/game-host';
import { GameBadges, GameIcon, GameLoading, GameNotice } from '@/components/game-parts';
import { useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useGameGroup } from '@/lib/use-game-group';
import { useGameText } from '@/lib/use-game-text';
import { api } from '../../convex/_generated/api';

/** A game's page: what it is and how to play, then where to play it. */
export default function GameDetails() {
  const { game: slug = '' } = useLocalSearchParams<{ game?: string }>();
  const { t, language } = useTranslation();
  const navigation = useAppNavigation();
  const text = useGameText();
  const { backend, proof } = useGameGroup();
  const catalogue = useSocialQuery(api.games.catalogue, { scene3d: true });
  const current = useSocialQuery(
    api.games.current,
    { ...(proof ?? { token: '', memberToken: '' }), scene3d: true },
    Boolean(proof),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const game = catalogue.data?.find((entry) => entry.slug === slug);
  const title = game ? text(game).name : t('Games');

  if (!game)
    return (
      <Screen>
        <ScreenHeader title={title} fallback="/games" />
        {catalogue.data ? (
          <GameNotice
            icon={CircleAlert}
            title={t('This game is not available.')}
            description={t('It may have been removed. Pick another game.')}
          />
        ) : catalogue.error ? (
          <GameNotice
            icon={WifiOff}
            title={t('Connection needed')}
            description={t('Games load when you are online.')}
          />
        ) : (
          <GameLoading label={t('Loading the game…')} />
        )}
      </Screen>
    );

  const local = game.modes.some((mode) => mode !== 'phones');
  // A group keeps one game at a time; an open one is joined from the games list.
  const groupGame = Boolean(current.data && current.data.status !== 'ended');
  const online = game.modes.includes('phones') && proof !== null;
  const copy = text(game);
  const openGroupGame = () => {
    if (!backend || !proof) return;
    setBusy(true);
    setError('');
    void backend
      .action(api.games.open, { ...proof, game: game.slug, locale: language, scene3d: true })
      .then(() => navigation.back())
      .catch((value: unknown) => setError(gameError(value)))
      .finally(() => setBusy(false));
  };

  return (
    <Screen>
      <ScreenHeader title={copy.name} fallback="/games" />
      <ScreenScroll>
        <View className="gap-6">
          <View className="items-center gap-3 pt-2">
            <GameIcon game={game} size={96} />
            <Text className="text-center text-2xl font-bold">{copy.name}</Text>
            <Text className="max-w-sm text-center text-muted-foreground">{copy.description}</Text>
            <GameBadges game={game} />
          </View>
          <Card className="gap-3 px-4 py-4">
            <Text className="text-base font-semibold">{t('How to play')}</Text>
            {copy.howToPlay.map((step, index) => (
              <View key={index} className="flex-row gap-3">
                <View className="size-6 items-center justify-center rounded-full bg-secondary">
                  <Text className="text-xs font-semibold text-secondary-foreground">
                    {index + 1}
                  </Text>
                </View>
                <Text className="min-w-0 flex-1 leading-6">{step}</Text>
              </View>
            ))}
          </Card>
          <View className="gap-2">
            {error ? <FieldStatus error description={t(error)} /> : null}
            {local ? (
              <Button
                size="lg"
                onPress={() => navigation.open({ pathname: '/play', params: { game: game.slug } })}
              >
                <Icon as={Smartphone} size={18} className="text-primary-foreground" />
                <Text>{t('Play on this phone')}</Text>
              </Button>
            ) : null}
            {online ? (
              <>
                <Button
                  size="lg"
                  variant={local ? 'outline' : 'default'}
                  disabled={busy || !backend || groupGame}
                  onPress={openGroupGame}
                >
                  <Icon
                    as={Users}
                    size={18}
                    className={local ? undefined : 'text-primary-foreground'}
                  />
                  <Text>{t('Play with the group')}</Text>
                </Button>
                <Text className="text-center text-xs text-muted-foreground">
                  {groupGame
                    ? t('Your group already has a game open.')
                    : t('Players who join see your name in the group.')}
                </Text>
              </>
            ) : null}
          </View>
        </View>
      </ScreenScroll>
    </Screen>
  );
}
