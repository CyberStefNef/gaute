/** One optional effect after input and the next paint, with no queue of old intents. */
export class DeferredAction {
  private cancel?: () => void;
  schedule(action: () => void) {
    this.clear();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    const run = () => {
      this.cancel = undefined;
      try {
        action();
      } catch {
        // Optional prefetch/mascot work cannot fail a completed navigation.
      }
    };
    if (typeof requestAnimationFrame === 'function')
      frame = requestAnimationFrame(() => {
        timer = setTimeout(run, 0);
      });
    else timer = setTimeout(run, 0);
    this.cancel = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }
  clear() {
    this.cancel?.();
    this.cancel = undefined;
  }
}
