import { lazy, Suspense } from 'react';
import { TurboModuleRegistry } from 'react-native';
import type { GameFrameProps } from './game-frame-props';

/**
 * Whether this binary can run game pages. react-native-webview needs its native
 * module as soon as it is imported, so an older binary must not import it.
 */
export const gameFrameAvailable = TurboModuleRegistry.get('RNCWebViewModule') != null;

const GameWebView = lazy(() => import('./game-webview'));

export function GameFrame(props: GameFrameProps) {
  if (!gameFrameAvailable) return null;
  return (
    <Suspense fallback={null}>
      <GameWebView {...props} />
    </Suspense>
  );
}
