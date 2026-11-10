import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { ConvexError } from 'convex/values';
import {
  PROTOCOL,
  THEME_COLORS,
  parseGameMessage,
  type GauteReaction,
  type Haptic,
  type HostMessage,
  type Snapshot,
  type Theme,
} from '@gaute/games-sdk/protocol';
import type { Json } from '@gaute/games-sdk/logic';
import { useAppTheme } from '@/lib/appearance';
import { useGaute } from '@/lib/gaute-context';
import type { GauteReaction as CompanionReaction } from '@/lib/gaute-presence';
import { useTranslation } from '@/lib/language';
import { gameDocument } from '@gaute/games-sdk/document';
import CircleAlert from 'lucide-react-native/icons/circle-alert';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { GameLoading, GameNotice } from './game-parts';
import { GameFrame } from './game-frame';
import type { GameFrameHandle } from './game-frame-props';

type ActResult = { ok: true } | { ok: false; reason: string };

/** What a game's moment looks like on Gaute, the companion below every screen. */
const COMPANION: Record<GauteReaction, CompanionReaction> = {
  wave: 'wave',
  celebrate: 'flip',
  oops: 'balance',
};
// Gaute reacts at most this often to one game, however often it asks.
const COMPANION_INTERVAL_MS = 2500;

// A page that has not drawn its first state by then is treated as failed.
const START_TIMEOUT_MS = 10000;

/** Turns a failed request into a sentence the game can show. */
export function gameError(error: unknown) {
  return error instanceof ConvexError && typeof error.data === 'string'
    ? error.data
    : 'Connection needed';
}

function haptic(style: Haptic) {
  if (Platform.OS === 'web') return;
  const done =
    style === 'selection'
      ? Haptics.selectionAsync()
      : style === 'success' || style === 'warning' || style === 'error'
        ? Haptics.notificationAsync(
            style === 'success'
              ? Haptics.NotificationFeedbackType.Success
              : style === 'warning'
                ? Haptics.NotificationFeedbackType.Warning
                : Haptics.NotificationFeedbackType.Error,
          )
        : Haptics.impactAsync(
            style === 'light'
              ? Haptics.ImpactFeedbackStyle.Light
              : style === 'heavy'
                ? Haptics.ImpactFeedbackStyle.Heavy
                : Haptics.ImpactFeedbackStyle.Medium,
          );
  void done.catch(() => {});
}

/**
 * Runs one game's page seamlessly inside the screen and relays its actions. The
 * page is revealed only after its first render, and follows the app's theme.
 */
export function GameHost({
  snapshot,
  client,
  label,
  act,
}: {
  snapshot: Snapshot;
  client: { script: string; style: string };
  label: string;
  act: (action: string, payload: Json) => Promise<ActResult>;
}) {
  const { isDark, colors } = useAppTheme();
  const { language, t } = useTranslation();
  const gaute = useGaute();
  const lastReaction = useRef(0);
  const companion = useCallback(
    (reaction: GauteReaction) => {
      const now = Date.now();
      if (now - lastReaction.current < COMPANION_INTERVAL_MS) return;
      lastReaction.current = now;
      gaute.react(COMPANION[reaction]);
    },
    [gaute],
  );
  // Gaute celebrates every finished game, whatever the game itself does.
  const finished = snapshot.status === 'ended' && snapshot.endedReason === 'finished';
  useEffect(() => {
    if (finished) companion('celebrate');
  }, [finished, companion]);
  const frame = useRef<GameFrameHandle>(null);
  const ready = useRef(false);
  // Each load of the page: a new document or a retry starts hidden, and is shown
  // once it has drawn its first state, or replaced by an error if it never does.
  const [attempt, setAttempt] = useState(0);
  const [shownFor, setShownFor] = useState<string>();
  const [failedFor, setFailedFor] = useState<string>();
  const theme = useMemo<Theme>(
    () => ({
      dark: isDark,
      colors: Object.fromEntries(
        THEME_COLORS.map((name) => [name, colors[name]]),
      ) as Theme['colors'],
      radius: `${colors.radius / 16}rem`,
    }),
    [isDark, colors],
  );
  // The page is written once with the theme it starts in; later changes are sent
  // as messages, so switching light or dark mode never reloads a running game.
  const [initialTheme] = useState(theme);
  const html = useMemo(
    () =>
      gameDocument(
        {
          ...client,
          style: client.style + '\n*{scrollbar-width:none}*::-webkit-scrollbar{display:none}',
        },
        language,
        initialTheme,
      ),
    [client, language, initialTheme],
  );
  const latest = useRef({ snapshot, theme, language });
  const send = useCallback((message: HostMessage) => frame.current?.send(message), []);
  useEffect(() => {
    latest.current = { snapshot, theme, language };
  });
  useEffect(() => {
    if (ready.current) send({ gaute: PROTOCOL, type: 'update', snapshot });
  }, [snapshot, send]);
  useEffect(() => {
    if (ready.current) send({ gaute: PROTOCOL, type: 'theme', theme });
  }, [theme, send]);
  const load = `${attempt}:${html}`;
  const shown = shownFor === load;
  const failed = failedFor === load && !shown;
  // A new load starts over: it must announce itself before it gets state.
  useEffect(() => {
    ready.current = false;
  }, [load]);
  // Each load that has not drawn by the deadline fails on its own.
  useEffect(() => {
    if (shown) return;
    const timer = setTimeout(() => setFailedFor(load), START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [load, shown]);
  const recent = useRef<number[]>([]);
  const onMessage = useCallback(
    (raw: unknown) => {
      const limited = () => {
        const now = Date.now();
        recent.current = recent.current.filter((at) => now - at < 1000);
        if (recent.current.length >= 10) return true;
        recent.current.push(now);
        return false;
      };
      const message = parseGameMessage(raw);
      if (!message) return;
      if (message.type === 'ready') {
        ready.current = true;
        const current = latest.current;
        send({
          gaute: PROTOCOL,
          type: 'init',
          locale: current.language,
          theme: current.theme,
          snapshot: current.snapshot,
        });
        return;
      }
      if (message.type === 'shown') {
        setShownFor(load);
        return;
      }
      // A crash before the first render; later errors are the game's to handle.
      if (message.type === 'failed') {
        if (shownFor !== load) setFailedFor(load);
        return;
      }
      // The server enforces its own limits; these keep a runaway page in check.
      if (message.type === 'haptic') {
        if (!limited()) haptic(message.style);
        return;
      }
      if (message.type === 'companion') {
        companion(message.reaction);
        return;
      }
      if (limited()) {
        send({
          gaute: PROTOCOL,
          type: 'result',
          id: message.id,
          ok: false,
          reason: t('Slow down a little.'),
        });
        return;
      }
      void act(message.action, message.payload)
        .catch((error: unknown): ActResult => ({ ok: false, reason: t(gameError(error)) }))
        .then((result) =>
          send({
            gaute: PROTOCOL,
            type: 'result',
            id: message.id,
            ok: result.ok,
            ...(result.ok ? {} : { reason: result.reason }),
          }),
        );
    },
    [act, companion, load, send, shownFor, t],
  );
  if (failed)
    return (
      <GameNotice
        icon={CircleAlert}
        title={t('This game could not start.')}
        description={t('Try again, or pick another game.')}
      >
        <Button variant="outline" onPress={() => setAttempt((value) => value + 1)}>
          <Text>{t('Try again')}</Text>
        </Button>
      </GameNotice>
    );
  return (
    <View className="min-h-0 flex-1">
      {/* The page stays hidden until it has drawn; the spinner shows meanwhile. */}
      {shown ? null : (
        <View className="absolute inset-0">
          <GameLoading label={t('Loading the game…')} />
        </View>
      )}
      <View className="min-h-0 flex-1" style={{ opacity: shown ? 1 : 0 }}>
        <GameFrame
          key={load}
          ref={frame}
          html={html}
          label={label}
          background={colors.background}
          onMessage={onMessage}
        />
      </View>
    </View>
  );
}
