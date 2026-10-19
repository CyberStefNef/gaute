import type { Surface, Point } from './types';

export type PointerDragCallbacks = {
  begin: (point: Point) => void;
  activate: () => void;
  move: (point: Point) => void;
  release: (point: Point, velocity: Point) => void;
};

/** Pointer capture survives leaving the actor, including very fast one-move drags. */
export function attachPointerDrag(element: HTMLElement, callbacks: PointerDragCallbacks) {
  let pointer: number | undefined,
    origin: Point,
    last: Point,
    active = false,
    suppressClick = 0;
  let samples: (Point & { time: number })[] = [];
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || pointer !== undefined) return;
    pointer = event.pointerId;
    active = false;
    origin = last = { x: event.clientX, y: event.clientY };
    samples = [{ ...last, time: performance.now() }];
    element.setPointerCapture(pointer);
    callbacks.begin(origin);
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    last = { x: event.clientX, y: event.clientY };
    const time = performance.now();
    samples.push({ ...last, time });
    samples = samples.filter((sample) => time - sample.time < 120);
    if (!active && Math.hypot(last.x - origin.x, last.y - origin.y) >= 6) {
      active = true;
      callbacks.activate();
    }
    if (active) {
      event.preventDefault();
      callbacks.move(last);
    }
  };
  const finish = (event?: PointerEvent) => {
    if (pointer === undefined || (event && event.pointerId !== pointer)) return;
    const id = pointer;
    pointer = undefined;
    if (event?.type === 'pointerup') last = { x: event.clientX, y: event.clientY };
    if (active) {
      suppressClick = performance.now() + 350;
      const first = samples.find((sample) => performance.now() - sample.time < 120);
      const elapsed = first ? Math.max(8, performance.now() - first.time) / 1000 : 1;
      callbacks.release(
        last,
        event?.type === 'pointerup' && first
          ? { x: (last.x - first.x) / elapsed, y: (last.y - first.y) / elapsed }
          : { x: 0, y: 0 },
      );
    }
    active = false;
    if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
  };
  const click = (event: MouseEvent) => {
    if (performance.now() < suppressClick) {
      suppressClick = 0;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  element.style.touchAction = 'none';
  element.addEventListener('pointerdown', down);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', finish);
  element.addEventListener('pointercancel', finish);
  element.addEventListener('lostpointercapture', finish);
  element.addEventListener('click', click, true);
  return () => {
    finish();
    element.removeEventListener('pointerdown', down);
    element.removeEventListener('pointermove', move);
    element.removeEventListener('pointerup', finish);
    element.removeEventListener('pointercancel', finish);
    element.removeEventListener('lostpointercapture', finish);
    element.removeEventListener('click', click, true);
  };
}

const ids = new WeakMap<Element, string>();
let sequence = 0;
/** Called at decision boundaries, never once per animation frame. */
export function readDOMSurfaces(
  root: HTMLElement,
  selector = '[data-companion-platform]',
): Surface[] {
  return [...root.querySelectorAll<HTMLElement>(selector)].flatMap((element) => {
    if (element.closest('[data-companion-ignore], [aria-hidden="true"], [inert]')) return [];
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0')
      return [];
    const rect = element.getBoundingClientRect();
    if (rect.width < 36 || rect.height < 1 || rect.bottom < 0 || rect.top > innerHeight) return [];
    // Skip clipped tops; an invisible ledge is not a landing surface.
    for (
      let parent = element.parentElement;
      parent && parent !== root;
      parent = parent.parentElement
    ) {
      if (/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY)) {
        const clip = parent.getBoundingClientRect();
        if (rect.top < clip.top || rect.top > clip.bottom) return [];
      }
    }
    let id = ids.get(element);
    if (!id) {
      id = `dom-${++sequence}`;
      ids.set(element, id);
    }
    return [
      {
        id,
        label: element.getAttribute('aria-label') ?? undefined,
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      },
    ];
  });
}
