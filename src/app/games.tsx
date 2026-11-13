import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { FunctionReturnType } from 'convex/server';
import type { Json } from '@gaute/games-sdk/logic';
import type { Snapshot } from '@gaute/games-sdk/protocol';
import Download from 'lucide-react-native/icons/download';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import { EmptyState, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { FieldStatus } from '@/components/ui/field-status';
import { GameHost, gameError } from '@/components/game-host';
import { gameFrameAvailable } from '@/components/game-frame';
import {
  GameCard,
  GameCardPlaceholder,
  GameLoading,
  GameNotice,
  MODE_ICONS,
} from '@/components/game-parts';
import { useSocialQuery } from '@/lib/social-context';
import { useGameGroup } from '@/lib/use-game-group';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { endMessage, type CatalogueGame } from '@/lib/games';
import { useGameText } from '@/lib/use-game-text';
import { api } from '../../convex/_generated/api';

type Session = NonNullable<FunctionReturnType<typeof api.games.current>>;

export default function Games() {
  return gameFrameAvailable ? <GamesHub /> : <GamesUnavailable />;
}

/** Shown by binaries built before games existed; Metro or web code may still be newer. */
function GamesUnavailable() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('Games')} fallback="/tonight" />
      <GameNotice
        icon={Download}
        title={t('Update Gaute to play')}
        description={t('Games need the latest version of the app.')}
      />
    </Screen>
  );
}

function GamesHub() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const text = useGameText();
  const { backend, proof } = useGameGroup();
  const catalogue = useSocialQuery(api.games.catalogue, { scene3d: true });
  const current = useSocialQuery(
    api.games.current,
    { ...(proof ?? { token: '', memberToken: '' }), scene3d: true },
    Boolean(proof),
  );
  const session = proof ? current.data : null;
  const playing = Boolean(session?.you && session.started);
  const bundle = useSocialQuery(
    api.games.bundle,
    { game: session?.game ?? '', scene3d: true },
    playing,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [browsing, setBrowsing] = useState(false);

  const call = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    void work()
      .catch((value: unknown) => setError(gameError(value)))
      .finally(() => setBusy(false));
  };
  const proofToken = proof?.token;
  const proofMember = proof?.memberToken;
  const sessionId = session?.id;
  const bundleHash = session?.bundle;
  const act = useCallback(
    async (action: string, payload: Json) => {
      if (!backend || !proofToken || !proofMember || !sessionId) throw Error('Connection needed');
      return backend.action(api.games.act, {
        token: proofToken,
        memberToken: proofMember,
        sessionId,
        bundleHash,
        action,
        payload,
      });
    },
    [backend, proofToken, proofMember, sessionId, bundleHash],
  );
  const snapshot = useMemo<Snapshot | null>(
    () =>
      session?.you && session.started
        ? {
            mode: 'phones',
            status: session.status === 'ended' ? 'ended' : 'playing',
            version: session.version,
            you: session.you,
            players: session.players.map(({ handle, name, host, left, you }) => ({
              handle,
              name,
              host,
              left,
              you,
            })),
            view: (session.view ?? null) as Json,
            result: (session.result ?? null) as Json,
            endedReason: session.endedReason,
          }
        : null,
    [session],
  );
  const games = catalogue.data ?? [];
  const gameOf = (slug: string) => games.find((game) => game.slug === slug);

  // Playing in the group: the game fills the screen.
  if (session && snapshot && !(browsing && session.status === 'ended')) {
    const game = gameOf(session.game);
    const title = game ? text(game).name : t('Games');
    const ended = session.status === 'ended';
    return (
      <Screen game>
        <View className="min-h-0 w-full flex-1">
          {bundle.data && bundle.data.hash === session.bundle ? (
            <GameHost
              snapshot={snapshot}
              client={bundle.data.client}
              label={title}
              act={act}
              controls={{
                back: () => {
                  if (ended) setBrowsing(true);
                  else navigation.back('/tonight');
                },
                ...(ended
                  ? {}
                  : {
                      leave: () =>
                        backend!.action(api.games.leave, {
                          ...proof!,
                          sessionId: session.id,
                          bundleHash: session.bundle,
                        }),
                      ...(session.host
                        ? {
                            end: () =>
                              backend!.action(api.games.end, {
                                ...proof!,
                                sessionId: session.id,
                                bundleHash: session.bundle,
                              }),
                          }
                        : {}),
                    }),
              }}
            />
          ) : bundle.data !== undefined ? (
            // The version this game started with was replaced or withdrawn; the
            // server ends it, and the reason shows below.
            <GameNotice
              icon={WifiOff}
              title={t(endMessage(session.endedReason))}
              description={t('It may have been removed. Pick another game.')}
            >
              <Button onPress={() => setBrowsing(true)}>
                <Text>{t('Back')}</Text>
              </Button>
            </GameNotice>
          ) : bundle.error ? (
            <GameNotice
              icon={WifiOff}
              title={t('Connection needed')}
              description={t('The game continues when you are back online.')}
            >
              <Button onPress={() => navigation.back('/tonight')}>
                <Text>{t('Back')}</Text>
              </Button>
            </GameNotice>
          ) : (
            <GameLoading label={t('Loading the game…')} />
          )}
        </View>
      </Screen>
    );
  }

  const lobby = session && session.status !== 'ended' ? session : null;
  return (
    <Screen>
      <ScreenHeader title={t('Games')} fallback="/tonight" />
      <ScreenScroll>
        <View className="gap-4">
          {lobby ? (
            <Lobby
              session={lobby}
              game={gameOf(lobby.game)}
              busy={busy || !backend}
              onJoin={() =>
                call(() =>
                  backend!.action(api.games.join, {
                    ...proof!,
                    sessionId: lobby.id,
                    bundleHash: lobby.bundle,
                    scene3d: true,
                  }),
                )
              }
              onLeave={() =>
                call(() =>
                  backend!.action(api.games.leave, {
                    ...proof!,
                    sessionId: lobby.id,
                    bundleHash: lobby.bundle,
                  }),
                )
              }
              onStart={() =>
                call(() =>
                  backend!.action(api.games.start, {
                    ...proof!,
                    sessionId: lobby.id,
                    bundleHash: lobby.bundle,
                  }),
                )
              }
              onEnd={() =>
                call(() =>
                  backend!.action(api.games.end, {
                    ...proof!,
                    sessionId: lobby.id,
                    bundleHash: lobby.bundle,
                  }),
                )
              }
            />
          ) : null}
          {error ? <FieldStatus error description={t(error)} /> : null}
          {catalogue.error && !catalogue.data ? (
            <EmptyState
              icon={<Icon as={WifiOff} size={24} className="text-secondary-foreground" />}
              title={t('Connection needed')}
              description={t('Games load when you are online.')}
            />
          ) : null}
          {!catalogue.data && !catalogue.error ? (
            <>
              <GameCardPlaceholder />
              <GameCardPlaceholder />
            </>
          ) : null}
          {games.map((game) => (
            <GameCard
              key={game.slug}
              game={game}
              onOpen={() => navigation.open({ pathname: '/game', params: { game: game.slug } })}
            />
          ))}
        </View>
      </ScreenScroll>
    </Screen>
  );
}

function Lobby({
  session,
  game,
  busy,
  onJoin,
  onLeave,
  onStart,
  onEnd,
}: {
  session: Session;
  game: CatalogueGame | undefined;
  busy: boolean;
  onJoin: () => void;
  onLeave: () => void;
  onStart: () => void;
  onEnd: () => void;
}) {
  const { t } = useTranslation();
  const text = useGameText();
  const players = session.players.filter((player) => !player.left);
  const min = game?.players.min ?? 2;
  const max = game?.players.max ?? 0;
  const joined = Boolean(session.you);
  const name = game ? text(game).name : t('Games');
  if (session.status === 'playing')
    return (
      <Card className="gap-1 px-4 py-4">
        <Text className="text-lg font-semibold">{name}</Text>
        <Text className="text-sm text-muted-foreground">
          {t('In progress. You can join the next game.')}
        </Text>
      </Card>
    );
  return (
    <Card className="gap-4 px-4 py-4">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="min-w-0 flex-1 text-lg font-semibold">{name}</Text>
        <Badge variant="secondary">
          <Icon as={MODE_ICONS.phones} size={12} className="text-secondary-foreground" />
          <Text>
            {players.length}/{max}
          </Text>
        </Badge>
      </View>
      <View className="flex-row flex-wrap gap-1.5">
        {players.map((player) => (
          <Badge key={player.handle} variant={player.you ? 'default' : 'outline'}>
            <Text>
              {player.name ?? t('Player')}
              {player.host ? ' · ' + t('Host') : ''}
            </Text>
          </Badge>
        ))}
      </View>
      {session.host && players.length < min ? (
        <Text className="text-sm text-muted-foreground">
          {t('Waiting for at least %{count} players', { count: min })}
        </Text>
      ) : null}
      <View className="gap-2">
        {session.canJoin ? (
          <>
            <Button disabled={busy} onPress={onJoin}>
              <Text>{t('Join game')}</Text>
            </Button>
            <Text className="text-center text-xs text-muted-foreground">
              {t('Joining shows your group name to the other players.')}
            </Text>
          </>
        ) : null}
        {session.host ? (
          <Button disabled={busy || players.length < min} onPress={onStart}>
            <Text>{t('Start game')}</Text>
          </Button>
        ) : null}
        <View className="flex-row gap-2">
          {joined && !session.host ? (
            <Button className="flex-1" variant="outline" disabled={busy} onPress={onLeave}>
              <Text>{t('Leave game')}</Text>
            </Button>
          ) : null}
          {session.host ? (
            <Button className="flex-1" variant="outline" disabled={busy} onPress={onEnd}>
              <Text>{t('Cancel game')}</Text>
            </Button>
          ) : null}
        </View>
      </View>
    </Card>
  );
}
