import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import type { FunctionReturnType } from 'convex/server';
import type { Json } from '@gaute/games-sdk/logic';
import type { Snapshot } from '@gaute/games-sdk/protocol';
import { EmptyNote, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { FieldStatus } from '@/components/ui/field-status';
import { GameHost, gameError } from '@/components/game-host';
import { gameFrameAvailable } from '@/components/game-frame';
import { GameMenu } from '@/components/game-menu';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { MODE_LABELS, endMessage, type CatalogueGame } from '@/lib/games';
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
      <ScreenScroll>
        <EmptyNote>{t('Install the latest Gaute app to play games.')}</EmptyNote>
      </ScreenScroll>
    </Screen>
  );
}

function GamesHub() {
  const { t, language } = useTranslation();
  const navigation = useAppNavigation();
  const text = useGameText();
  const { backend } = useSocial();
  const s = useStore(
    useShallow((state) => ({
      shared: state.shared,
      readonly: state.readonly,
      groupClosed: state.groupClosed,
      leftTonight: state.leftTonight,
      groupUnavailable: state.groupUnavailable,
      currentGroupProof: state.currentGroupProof,
    })),
  );
  const inGroup =
    s.shared && !s.readonly && !s.groupClosed && !s.leftTonight && !s.groupUnavailable;
  let proof: { token: string; memberToken: string } | null = null;
  if (inGroup)
    try {
      proof = s.currentGroupProof();
    } catch {
      proof = null;
    }
  const catalogue = useSocialQuery(api.games.catalogue, {});
  const current = useSocialQuery(
    api.games.current,
    proof ?? { token: '', memberToken: '' },
    Boolean(proof),
  );
  const session = proof ? current.data : null;
  const playing = Boolean(session?.you && session.started);
  const bundle = useSocialQuery(api.games.bundle, { game: session?.game ?? '' }, playing);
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
  const act = useCallback(
    async (action: string, payload: Json) => {
      if (!backend || !proofToken || !proofMember || !sessionId) throw Error('Connection needed');
      return backend.action(api.games.act, {
        token: proofToken,
        memberToken: proofMember,
        sessionId,
        action,
        payload,
      });
    },
    [backend, proofToken, proofMember, sessionId],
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
    const run = (fn: typeof api.games.leave | typeof api.games.end) =>
      call(() => backend!.action(fn, { ...proof!, sessionId: session.id }));
    return (
      <Screen>
        <ScreenHeader
          title={title}
          fallback="/tonight"
          action={
            ended ? null : (
              <GameMenu
                items={[
                  { label: t('Leave game'), disabled: busy, onPress: () => run(api.games.leave) },
                  ...(session.host
                    ? [{ label: t('End game'), disabled: busy, onPress: () => run(api.games.end) }]
                    : []),
                ]}
              />
            )
          }
        />
        <View className="min-h-0 w-full max-w-[760px] flex-1 self-center">
          {bundle.data && bundle.data.hash === session.bundle ? (
            <GameHost snapshot={snapshot} client={bundle.data.client} label={title} act={act} />
          ) : bundle.data !== undefined ? (
            // The version this game started with was replaced or withdrawn; the
            // server ends it, and the reason shows below.
            <View className="min-h-0 flex-1" />
          ) : (
            <View className="px-4">
              <EmptyNote>{t(bundle.error ? 'Connection needed' : 'Loading the game…')}</EmptyNote>
            </View>
          )}
          {ended || error ? (
            <View className="gap-2 px-4 pb-4">
              {ended ? <FieldStatus description={t(endMessage(session.endedReason))} /> : null}
              {error ? <FieldStatus error description={t(error)} /> : null}
              {ended ? (
                <Button onPress={() => setBrowsing(true)}>
                  <Text>{t('Play another game')}</Text>
                </Button>
              ) : null}
            </View>
          ) : null}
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
                call(() => backend!.action(api.games.join, { ...proof!, sessionId: lobby.id }))
              }
              onLeave={() =>
                call(() => backend!.action(api.games.leave, { ...proof!, sessionId: lobby.id }))
              }
              onStart={() =>
                call(() => backend!.action(api.games.start, { ...proof!, sessionId: lobby.id }))
              }
              onEnd={() =>
                call(() => backend!.action(api.games.end, { ...proof!, sessionId: lobby.id }))
              }
            />
          ) : null}
          {error ? <FieldStatus error description={t(error)} /> : null}
          {catalogue.error ? <FieldStatus error description={t('Connection needed')} /> : null}
          {!catalogue.data && !catalogue.error ? (
            <EmptyNote>{t('Loading games…')}</EmptyNote>
          ) : null}
          {!inGroup ? (
            <Text className="text-sm text-muted-foreground">
              {t('Play on one phone now, or join tonight’s group to play on everyone’s phones.')}
            </Text>
          ) : null}
          {games.map((game) => {
            const local = game.modes.some((mode) => mode !== 'phones');
            const online = game.modes.includes('phones') && inGroup && !lobby;
            return (
              <Card key={game.slug} className="gap-3 px-4 py-4">
                <Text className="text-lg font-semibold">{text(game).name}</Text>
                <Text className="text-sm">{text(game).description}</Text>
                <Text className="text-sm text-muted-foreground">
                  {t('%{min}–%{max} players', { min: game.players.min, max: game.players.max })}
                  {' · '}
                  {game.modes.map((mode) => t(MODE_LABELS[mode])).join(' · ')}
                </Text>
                {online ? (
                  <Text className="text-xs text-muted-foreground">
                    {t('Players who join see your name in the group.')}
                  </Text>
                ) : null}
                <View className="flex-row flex-wrap gap-2">
                  {online ? (
                    <Button
                      disabled={busy || !backend}
                      onPress={() =>
                        call(async () => {
                          await backend!.action(api.games.open, {
                            ...proof!,
                            game: game.slug,
                            locale: language,
                          });
                          setBrowsing(false);
                        })
                      }
                    >
                      <Text>{t('Play with the group')}</Text>
                    </Button>
                  ) : null}
                  {local ? (
                    <Button
                      variant={online ? 'outline' : 'default'}
                      onPress={() =>
                        navigation.open({ pathname: '/play', params: { game: game.slug } })
                      }
                    >
                      <Text>{t('Play on this phone')}</Text>
                    </Button>
                  ) : null}
                </View>
              </Card>
            );
          })}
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
  const joined = Boolean(session.you);
  if (session.status === 'playing')
    return (
      <Card className="gap-2 px-4 py-4">
        <Text className="text-lg font-semibold">{t('A game is in progress')}</Text>
        <Text className="text-sm text-muted-foreground">{t('You can join the next game.')}</Text>
      </Card>
    );
  return (
    <Card className="gap-3 px-4 py-4">
      <Text className="text-lg font-semibold">{game ? text(game).name : t('Games')}</Text>
      <Text className="text-sm text-muted-foreground">
        {t('Players (%{count}/%{max})', { count: players.length, max: game?.players.max ?? 0 })}
      </Text>
      <View className="gap-1">
        {players.map((player) => (
          <Text key={player.handle}>
            {player.name ?? t('Player')}
            {player.host ? ' · ' + t('Host') : ''}
          </Text>
        ))}
      </View>
      {session.canJoin ? (
        <Text className="text-xs text-muted-foreground">
          {t('Joining shows your group name to the other players.')}
        </Text>
      ) : null}
      {session.host && players.length < min ? (
        <Text className="text-sm text-muted-foreground">
          {t('Needs at least %{count} players', { count: min })}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {session.canJoin ? (
          <Button disabled={busy} onPress={onJoin}>
            <Text>{t('Join game')}</Text>
          </Button>
        ) : null}
        {session.host ? (
          <Button disabled={busy || players.length < min} onPress={onStart}>
            <Text>{t('Start game')}</Text>
          </Button>
        ) : null}
        {joined ? (
          <Button variant="outline" disabled={busy} onPress={onLeave}>
            <Text>{t('Leave game')}</Text>
          </Button>
        ) : null}
        {session.host ? (
          <Button variant="outline" disabled={busy} onPress={onEnd}>
            <Text>{t('End game')}</Text>
          </Button>
        ) : null}
      </View>
    </Card>
  );
}
