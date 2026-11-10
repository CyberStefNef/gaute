import {
  rememberGameContent,
  restoreGameContent,
  type GameContentHistory,
} from '@/lib/game-content-history';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import CircleAlert from 'lucide-react-native/icons/circle-alert';
import Download from 'lucide-react-native/icons/download';
import Plus from 'lucide-react-native/icons/plus';
import Smartphone from 'lucide-react-native/icons/smartphone';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import X from 'lucide-react-native/icons/x';
import type { Json, Mode } from '@gaute/games-sdk/logic';
import type { Snapshot } from '@gaute/games-sdk/protocol';
import { SHARED_VIEW, type RuntimeOutcome, type RuntimeRequest } from '@gaute/games-sdk/runtime';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { Icon } from '@/components/ui/icon';
import { FieldStatus } from '@/components/ui/field-status';
import { GameHost } from '@/components/game-host';
import { gameFrameAvailable } from '@/components/game-frame';
import { GameMenu } from '@/components/game-menu';
import { GameLoading, GameNotice, MODE_ICONS } from '@/components/game-parts';
import { GameRules, GameRulesFailure, type GameRulesHandle } from '@/components/game-rules';
import { useSocialQuery } from '@/lib/social-context';
import { useGaute } from '@/lib/gaute-context';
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
let contentHistory: GameContentHistory = {};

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
      <GameNotice
        icon={Download}
        title={t('Update Gaute to play')}
        description={t('Games need the latest version of the app.')}
      />
    </Screen>
  );
}

function LocalPlay() {
  const { game: slug = '' } = useLocalSearchParams<{ game?: string }>();
  const { t, language } = useTranslation();
  const gaute = useGaute();
  const text = useGameText();
  const catalogue = useSocialQuery(api.games.catalogue, { scene3d: true });
  const bundle = useSocialQuery(api.games.bundle, { game: slug, scene3d: true }, Boolean(slug));
  const game = catalogue.data?.find((entry) => entry.slug === slug);
  const modes = (game?.modes.filter((mode) => mode !== 'phones') ?? []) as LocalMode[];
  const rules = useRef<GameRulesHandle>(null);
  const [local, setLocalState] = useState<LocalGame | undefined>(() =>
    kept?.slug === slug ? kept : undefined,
  );
  const setLocal = useCallback((next: LocalGame | undefined) => {
    if (next) contentHistory = rememberGameContent(contentHistory, next.slug, next.state);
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
    const setup: RuntimeRequest = {
      op: 'setup',
      mode: startMode,
      players: handles,
      locale: language,
      seed,
    };
    const outcome = await (async () => {
      const initial = await run(setup);
      if (initial === 'failed') return initial;
      const restore = restoreGameContent(setup, initial, contentHistory[slug] ?? []);
      return restore ? await run(restore) : initial;
    })().finally(() => setBusy(false));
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
      if (action === 'restoreContent') return { ok: false as const, reason: t('Game over') };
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

  // Gaute waves the phone over to the next player.
  const passTo =
    current?.mode === 'pass' && current.turn && current.holder !== current.turn
      ? current.turn
      : null;
  useEffect(() => {
    if (passTo) gaute.react('wave');
  }, [passTo, gaute]);

  const rulesFrame = bundle.data ? <GameRules ref={rules} logic={bundle.data.logic} /> : null;
  if (!slug || (catalogue.data && !game))
    return (
      <Screen>
        <ScreenHeader title={t('Games')} fallback="/games" />
        <GameNotice
          icon={CircleAlert}
          title={t('This game is not available.')}
          description={t('It may have been removed. Pick another game.')}
        />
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
        {/* Gaute stands on the tab bar (48 pt): the game ends above him, as screens do. */}
        <View className="min-h-0 w-full max-w-[760px] flex-1 self-center pb-12">
          {rulesFrame}
          {gate ? (
            <View className="flex-1 items-center justify-center gap-3 px-5 pb-16">
              <View className="mb-2 size-16 items-center justify-center rounded-full bg-secondary">
                <Icon as={Smartphone} size={28} className="text-secondary-foreground" />
              </View>
              <Text className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
                {t('Pass the phone to')}
              </Text>
              <Text className="text-center text-4xl font-bold">{holderName}</Text>
              <Button
                size="lg"
                className="mt-6 w-full max-w-sm"
                onPress={() => setLocal({ ...current, holder: current.turn })}
              >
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
            <View className="gap-3 border-t border-border px-4 pt-3 pb-4">
              <FieldStatus description={t(endMessage(current.endedReason))} />
              <View className="flex-row gap-2">
                <Button className="flex-1" variant="outline" onPress={() => setLocal(undefined)}>
                  <Text>{t('Change players')}</Text>
                </Button>
                <Button
                  className="flex-1"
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
            </View>
          ) : null}
        </View>
      </Screen>
    );
  }

  // An empty name plays as "Player 2"; names must differ so turns are clear.
  const named = rows.map(
    (name, index) => name.trim() || t('Player %{number}', { number: index + 1 }),
  );
  const duplicate = new Set(named.map((name) => name.toLocaleLowerCase())).size !== named.length;
  const valid = named.length >= min && named.length <= max && !duplicate;
  const loading = !game || !bundle.data;
  return (
    <Screen>
      <ScreenHeader title={title} fallback="/games" />
      {rulesFrame}
      {loading ? (
        catalogue.error || bundle.error ? (
          <GameNotice
            icon={WifiOff}
            title={t('Connection needed')}
            description={t('Games load when you are online.')}
          />
        ) : (
          <GameLoading label={t('Loading the game…')} />
        )
      ) : (
        <ScreenScroll keyboardShouldPersistTaps="handled">
          <View className="gap-6">
            {modes.length > 1 ? (
              <ToggleGroup
                type="single"
                variant="outline"
                value={chosenMode}
                accessibilityLabel={t('How to play')}
                className="w-full"
                onValueChange={(next) => {
                  if (next) setMode(next as LocalMode);
                }}
              >
                {modes.map((option, index) => (
                  <ToggleGroupItem
                    key={option}
                    value={option}
                    isFirst={index === 0}
                    isLast={index === modes.length - 1}
                    className="min-h-12 flex-1 px-2"
                  >
                    <Icon as={MODE_ICONS[option]} size={16} />
                    <Text>{t(MODE_LABELS[option])}</Text>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : null}
            <View className="gap-2">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-semibold">{t('Players')}</Text>
                <Badge variant="secondary">
                  <Text>
                    {rows.length}/{max}
                  </Text>
                </Badge>
              </View>
              {rows.map((name, index) => (
                <View key={index} className="flex-row items-center gap-1">
                  <Input
                    className="min-w-0 flex-1"
                    value={name}
                    maxLength={NAME_LIMIT}
                    placeholder={t('Player %{number}', { number: index + 1 })}
                    accessibilityLabel={t('Player %{number}', { number: index + 1 })}
                    autoCapitalize="words"
                    autoCorrect={false}
                    returnKeyType={index === rows.length - 1 ? 'done' : 'next'}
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
                      <Icon as={X} size={18} className="text-muted-foreground" />
                    </Button>
                  ) : null}
                </View>
              ))}
              {rows.length < max ? (
                <Button variant="ghost" onPress={() => setNames([...rows, ''])}>
                  <Icon as={Plus} size={16} />
                  <Text>{t('Add player')}</Text>
                </Button>
              ) : null}
              {duplicate ? (
                <FieldStatus error description={t('Give everyone a different name.')} />
              ) : null}
            </View>
            {error ? <FieldStatus error description={t(error)} /> : null}
            <View className="gap-2">
              <Button
                size="lg"
                disabled={busy || !valid || !chosenMode}
                onPress={() => void start(named, chosenMode!)}
              >
                <Text>{t('Start game')}</Text>
              </Button>
              <Text className="text-center text-xs text-muted-foreground">
                {t('Names stay on this phone.')}
              </Text>
            </View>
          </View>
        </ScreenScroll>
      )}
    </Screen>
  );
}
