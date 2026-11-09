import type { Ref } from 'react';

export type GameFrameHandle = { send: (message: unknown) => void };
export type GameFrameProps = {
  /** The complete sandboxed document from gameDocument(). */
  html: string;
  label: string;
  background: string;
  /** Raw, untrusted messages from the page; the caller validates them. */
  onMessage: (message: unknown) => void;
  /** A hidden frame (the on-device rules runner) takes no space or focus. */
  hidden?: boolean;
  ref?: Ref<GameFrameHandle>;
};
