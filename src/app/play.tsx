import { useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import Trash from 'lucide-react-native/icons/trash';
import type { Json, Mode } from '@gaute/games-sdk/logic';
import type { Snapshot } from '@gaute/games-sdk/protocol';
import { SHARED_VIEW, type RuntimeOutcome, type RuntimeRequest } from '@gaute/games-sdk/runtime';
import { EmptyNote, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { Icon } from '@/components/ui/icon';
import { FieldStatus } from '@/components/ui/field-status';
import { GameHost } from '@/components/game-host';
import { gameFrameAvailable } from '@/components/game-frame';
import { GameMenu } from '@/components/game-menu';
import { GameRules, GameRulesFailure, type GameRulesHandle } from '@/components/game-rules';
import { useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { MODE_LABELS, endMessage } from '@/lib/games';
import { useGameText } from '@/lib/use-game-text';
import { api } from '../../convex/_generated/api';

type LocalMode = Exclude<Mode, 'phones'>;
type LocalGame = {
  slug: string;
  hash: string;
  mode: LocalMode;
  players: { handle: string; name: string }[];
  seed: number;
  version: number;
  state: string;
  views: Record<string, string>;
  /** Pass-the-phone: who should hold the phone, and who confirmed holding it. */
  turn: string | null;
  holder: string | null;
  status: 'playing' | 'ended';
  result: string | null;
  endedReason: string | null;
};

// Local games live only in memory: typed names never reach storage or a server.
// Leaving the screen keeps the game; closing the app ends it.
let kept: LocalGame | undefined;

const NAME_LIMIT = 30;

export default function Play() {
  return gameFrameAvailable ? <LocalPlay /> : <GamesUnavailable />;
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

function LocalPlay() {
  const { game: slug = '' } = useLocalSearchParams<{ game?: string }>();
  const { t, language } = useTranslation();
  const text = useGameText();
  const catalogue = useSocialQuery(api.games.catalogue, {});
  const bundle = useSocialQuery(api.games.bundle, { game: slug }, Boolean(slug));
  const game = catalogue.data?.find((entry) => entry.slug === slug);
  const modes = (game?.modes.filter((mode) => mode !== 'phones') ?? []) as LocalMode[];
  const rules = useRef<GameRulesHandle>(null);
  const [local, setLocalState] = useState<LocalGame | undefined>(() =>
    kept?.slug === slug ? kept : undefined,
  );
  const setLocal = useCallback((next: LocalGame | undefined) => {
    kept = next;
    setLocalState(next);
  }, []);
  const [mode, setMode] = useState<LocalMode | undefined>();
  const [names, setNames] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const chosenMode = mode ?? modes[0];
  const min = game?.players.min ?? 2;
  const max = game?.players.max ?? 2;
  const rows = names.length >= min ? names : [...names, ...Array(min - names.length).fill('')];
  const current = local && bundle.data && local.hash === bundle.data.hash ? local : undefined;
  const title = game ? text(game).name : t('Games');

  const run = useCallback(async (request: RuntimeRequest): Promise<RuntimeOutcome | 'failed'> => {
    try {
      return await rules.current!.run(request);
    } catch (failure) {
      if (failure instanceof GameRulesFailure) return 'failed';
      throw failure;
    }
  }, []);

  const start = async (players: string[], startMode: LocalMode) => {
    if (!bundle.data) return;
    setBusy(true);
    setError('');
    const seed = Math.floor(Math.random() * 2 ** 31);
    const handles = players.map((_, i) => `p${i + 1}`);
    const outcome = await run({
      op: 'setup',
      mode: startMode,
      players: handles,
      locale: language,
      seed,
    }).finally(() => setBusy(false));
    if (outcome === 'failed' || !outcome.ok || 'unsupported' in outcome) {
      setError('This game stopped working.');
      return;
    }
    setLocal({
      slug,
      hash: bundle.data.hash,
      mode: startMode,
      players: players.map((name, i) => ({ handle: handles[i], name })),
      seed,
      version: 1,
      state: outcome.state,
      views: outcome.views,
      turn: outcome.turn ?? null,
      holder: null,
      status: outcome.ended === undefined ? 'playing' : 'ended',
      result: outcome.ended ?? null,
      endedReason: outcome.ended === undefined ? null : 'finished',
    });
  };

  const viewer = current?.mode === 'pass' && current.turn ? current.turn : null;
  // Actions run one at a time. Each belongs to the moment it was sent: if an earlier
  // action moved the game on, or the phone changed hands, it is refused instead of
  // being played by whoever holds the phone now.
  const actions = useRef<Promise<unknown>>(Promise.resolve());
  const perform = useCallback(
    async (origin: LocalGame | undefined, action: string, payload: Json) => {
      const game = kept;
      if (!game || game.status !== 'playing') return { ok: false as const, reason: t('Game over') };
      if (
        !origin ||
        origin.seed !== game.seed ||
        origin.version !== game.version ||
        origin.holder !== game.holder ||
        (game.mode === 'pass' && game.turn !== null && game.holder !== game.turn)
      )
        return { ok: false as const, reason: t('The game moved on. Try again.') };
      // The game was ended or restarted while its rules were running.
      const stale = () => kept?.seed !== game.seed || kept.version !== game.version;
      const outcome = await run({
        op: 'action',
        mode: game.mode,
        state: game.state,
        players: game.players.map((player) => player.handle),
        playerId: game.mode === 'pass' ? game.turn : null,
        action,
        payload,
        seed: (game.seed + game.version * 7919) | 0,
      });
      if (stale()) return { ok: false as const, reason: t('Game over') };
      if (outcome === 'failed') {
        setLocal({ ...game, status: 'ended', endedReason: 'failed' });
        return { ok: false as const, reason: t('This game stopped working.') };
      }
      if (!outcome.ok) return outcome;
      if ('unsupported' in outcome) return { ok: true as const };
      setLocal({
        ...game,
        version: game.version + 1,
        state: outcome.state,
        views: outcome.views,
        turn: outcome.turn ?? null,
        // The confirmed holder keeps the phone until the turn moves on.
        holder: outcome.turn && outcome.turn === game.turn ? game.holder : null,
        status: outcome.ended === undefined ? 'playing' : 'ended',
        result: outcome.ended ?? null,
        endedReason: outcome.ended === undefined ? null : 'finished',
      });
      return { ok: true as const };
    },
    [run, setLocal, t],
  );
  const act = useCallback(
    (action: string, payload: Json) => {
      const origin = kept;
      const result = actions.current.then(() => perform(origin, action, payload));
      actions.current = result.catch(() => {});
      return result;
    },
    [perform],
  );
  const snapshot = useMemo<Snapshot | null>(() => {
    if (!current) return null;
    const view = current.views[viewer ?? SHARED_VIEW];
    return {
      mode: current.mode,
      status: current.status,
      version: current.version,
      you: viewer,
      players: current.players.map(({ handle, name }) => ({
        handle,
        name,
        host: false,
        left: false,
        you: handle === viewer,
      })),
      view: view === undefined ? null : (JSON.parse(view) as Json),
      result: current.result === null ? null : (JSON.parse(current.result) as Json),
      endedReason: current.endedReason,
    };
  }, [current, viewer]);

  const rulesFrame = bundle.data ? <GameRules ref={rules} logic={bundle.data.logic} /> : null;
  if (!slug || (catalogue.data && !game))
    return (
      <Screen>
        <ScreenHeader title={t('Games')} fallback="/games" />
        <ScreenScroll>
          <EmptyNote>{t('This game is not available.')}</EmptyNote>
        </ScreenScroll>
      </Screen>
    );

  if (current && snapshot) {
    const gate = current.mode === 'pass' && current.turn && current.holder !== current.turn;
    const holderName = current.players.find((p) => p.handle === current.turn)?.name ?? '';
    return (
      <Screen>
        <ScreenHeader
          title={title}
          fallback="/games"
          action={
            <GameMenu items={[{ label: t('End game'), onPress: () => setLocal(undefined) }]} />
          }
        />
        <View className="min-h-0 w-full max-w-[760px] flex-1 self-center">
          {rulesFrame}
          {gate ? (
            <View className="flex-1 items-center justify-center gap-4 px-6">
              <Text className="text-center text-2xl font-semibold">
                {t('Pass the phone to %{name}', { name: holderName })}
              </Text>
              <Text className="text-center text-sm text-muted-foreground">
                {t('Only %{name} should look at the next screen.', { name: holderName })}
              </Text>
              <Button onPress={() => setLocal({ ...current, holder: current.turn })}>
                <Text>{t('I am %{name}', { name: holderName })}</Text>
              </Button>
            </View>
          ) : (
            <GameHost
              key={viewer ?? SHARED_VIEW}
              snapshot={snapshot}
              client={bundle.data!.client}
              label={title}
              act={act}
            />
          )}
          {current.status === 'ended' ? (
            <View className="gap-2 px-4 pb-4">
              <FieldStatus description={t(endMessage(current.endedReason))} />
              <Button
                disabled={busy}
                onPress={() =>
                  void start(
                    current.players.map((p) => p.name),
                    current.mode,
                  )
                }
              >
                <Text>{t('Play again')}</Text>
              </Button>
            </View>
          ) : null}
        </View>
      </Screen>
    );
  }

  const trimmed = rows.map((name) => name.trim());
  const valid =
    trimmed.length >= min &&
    trimmed.length <= max &&
    trimmed.every((name) => name.length > 0 && name.length <= NAME_LIMIT) &&
    new Set(trimmed.map((name) => name.toLocaleLowerCase())).size === trimmed.length;
  return (
    <Screen>
      <ScreenHeader title={title} fallback="/games" />
      <ScreenScroll keyboardShouldPersistTaps="handled">
        {rulesFrame}
        <View className="gap-4">
          {!game || !bundle.data ? (
            <EmptyNote>
              {t(catalogue.error || bundle.error ? 'Connection needed' : 'Loading the game…')}
            </EmptyNote>
          ) : (
            <>
              <Text className="text-sm">{text(game).description}</Text>
              {modes.length > 1 ? (
                <View className="flex-row flex-wrap gap-2">
                  {modes.map((option) => (
                    <Button
                      key={option}
                      variant={option === chosenMode ? 'default' : 'outline'}
                      accessibilityState={{ selected: option === chosenMode }}
                      onPress={() => setMode(option)}
                    >
                      <Text>{t(MODE_LABELS[option])}</Text>
                    </Button>
                  ))}
                </View>
              ) : chosenMode ? (
                <Text className="text-sm text-muted-foreground">{t(MODE_LABELS[chosenMode])}</Text>
              ) : null}
              <View className="gap-2">
                <Text className="font-medium">
                  {t('Players (%{count}/%{max})', { count: rows.length, max })}
                </Text>
                {rows.map((name, index) => (
                  <View key={index} className="flex-row items-center gap-2">
                    <Input
                      className="min-w-0 flex-1"
                      value={name}
                      maxLength={NAME_LIMIT}
                      placeholder={t('Player %{number}', { number: index + 1 })}
                      accessibilityLabel={t('Player %{number}', { number: index + 1 })}
                      autoCapitalize="words"
                      autoCorrect={false}
                      onChangeText={(value) =>
                        setNames(rows.map((row, i) => (i === index ? value : row)))
                      }
                    />
                    {rows.length > min ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        accessibilityLabel={t('Remove player %{number}', { number: index + 1 })}
                        onPress={() => setNames(rows.filter((_, i) => i !== index))}
                      >
                        <Icon as={Trash} size={18} />
                      </Button>
                    ) : null}
                  </View>
                ))}
                {rows.length < max ? (
                  <Button variant="outline" onPress={() => setNames([...rows, ''])}>
                    <Text>{t('Add player')}</Text>
                  </Button>
                ) : null}
                <Text className="text-xs text-muted-foreground">
                  {t('Names stay on this phone and are not saved.')}
                </Text>
              </View>
              {error ? <FieldStatus error description={t(error)} /> : null}
              <Button
                disabled={busy || !valid || !chosenMode}
                onPress={() => void start(trimmed, chosenMode!)}
              >
                <Text>{t('Start game')}</Text>
              </Button>
            </>
          )}
        </View>
      </ScreenScroll>
    </Screen>
  );
}
