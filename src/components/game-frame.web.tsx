import { useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { scene3dDocument } from '../lib/game-3d/scene3d-document';
import type { GameFrameProps } from './game-frame-props';

// Web: a sandboxed iframe without allow-same-origin, so the game runs in an
// opaque origin with no access to the app's storage, cookies or DOM. The page's
// CSP blocks network access, and only this frame's messages are accepted.
/** Browsers always support game pages. */
export const gameFrameAvailable = true;

export function GameFrame({ html, label, background, onMessage, hidden, ref }: GameFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const source = useMemo(() => (hidden ? html : scene3dDocument(html)), [html, hidden]);
  const handler = useRef(onMessage);
  useEffect(() => {
    handler.current = onMessage;
  }, [onMessage]);
  useImperativeHandle(
    ref,
    () => ({ send: (message) => frame.current?.contentWindow?.postMessage(message, '*') }),
    [],
  );
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      handler.current(event.data);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  return (
    <iframe
      ref={frame}
      title={label}
      srcDoc={source}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow=""
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      style={
        hidden
          ? {
              position: 'absolute',
              width: 1,
              height: 1,
              border: 0,
              opacity: 0,
              pointerEvents: 'none',
            }
          : { border: 0, width: '100%', height: '100%', flex: 1, background, display: 'block' }
      }
    />
  );
}
