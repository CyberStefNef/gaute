import { checkGameRuntimeOutcome } from '@/lib/game-runtime-limits';
import { memo, useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import type { RuntimeOutcome, RuntimeRequest } from '@gaute/games-sdk/runtime';
import { gameRulesDocument } from '@gaute/games-sdk/document';
import { GameFrame } from './game-frame';
import type { GameFrameHandle } from './game-frame-props';

export type GameRulesHandle = { run: (request: RuntimeRequest) => Promise<RuntimeOutcome> };
/** The game's own rules failed or hung; the game cannot continue. */
export class GameRulesFailure extends Error {}

const TIMEOUT_MS = 3000;

/**
 * Runs a game's rules on this device in a hidden sandboxed page with the same
 * runtime the server uses. A request that hangs is abandoned and the page reloaded.
 */
// Memoized: the screen around it re-renders on every keystroke, and the hidden
// page must stay untouched while a game is being set up or played.
export const GameRules = memo(function GameRules({
  logic,
  ref,
}: {
  logic: string;
  ref?: Ref<GameRulesHandle>;
}) {
  const html = useMemo(() => gameRulesDocument(logic), [logic]);
  const [generation, setGeneration] = useState(0);
  const frame = useRef<GameFrameHandle>(null);
  const ready = useRef(false);
  const queue = useRef<{ id: number; request: string }[]>([]);
  const pending = useRef(
    new Map<number, { resolve: (value: RuntimeOutcome) => void; reject: (error: Error) => void }>(),
  );
  const next = useRef(1);
  const fail = useCallback((id: number, reason: string) => {
    pending.current.get(id)?.reject(new GameRulesFailure(reason));
    pending.current.delete(id);
  }, []);
  useImperativeHandle(
    ref,
    () => ({
      run: (request) =>
        new Promise<RuntimeOutcome>((resolve, reject) => {
          const id = next.current++;
          const message = { id, request: JSON.stringify(request) };
          pending.current.set(id, { resolve, reject });
          setTimeout(() => {
            if (!pending.current.has(id)) return;
            fail(id, 'timeout');
            ready.current = false;
            setGeneration((value) => value + 1);
          }, TIMEOUT_MS);
          if (ready.current) frame.current?.send({ gaute: 1, type: 'run', ...message });
          else queue.current.push(message);
        }),
    }),
    [fail],
  );
  const onMessage = useCallback(
    (raw: unknown) => {
      let message = raw;
      if (typeof message === 'string')
        try {
          message = JSON.parse(message);
        } catch {
          return;
        }
      const data = message as { gaute?: unknown; type?: unknown; id?: unknown };
      if (!data || data.gaute !== 1) return;
      if (data.type === 'ready') {
        ready.current = true;
        for (const queued of queue.current.splice(0))
          frame.current?.send({ gaute: 1, type: 'run', ...queued });
        return;
      }
      if (data.type !== 'ran' || typeof data.id !== 'number') return;
      const { outcome, failed } = message as { outcome?: unknown; failed?: unknown };
      const waiting = pending.current.get(data.id);
      if (!waiting) return;
      if (typeof outcome !== 'string') return fail(data.id, String(failed ?? 'failed'));
      try {
        waiting.resolve(checkGameRuntimeOutcome(JSON.parse(outcome) as RuntimeOutcome));
      } catch {
        return fail(data.id, 'malformed outcome');
      }
      pending.current.delete(data.id);
    },
    [fail],
  );
  return (
    <GameFrame
      key={`${html.length}:${generation}`}
      ref={frame}
      html={html}
      label=""
      background="transparent"
      onMessage={onMessage}
      hidden
    />
  );
});
