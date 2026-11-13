import { create } from 'zustand';
import type { AppTab } from './navigation';

/**
 * The app tour: offered once on a fresh install, replayable from Settings.
 * Each step opens a primary tab and spotlights one control on it.
 */
export const APP_TOUR_KEY = 'appTourOfferedVersion';
export const APP_TOUR_VERSION = 1;

export type TourTargetId =
  | 'search'
  | 'price-sort'
  | 'group'
  | 'route-planner'
  | 'name-setup'
  | 'manage-friends'
  | 'friends-status'
  | 'friends-map'
  | 'community-sections'
  | 'inbox'
  | 'ghost'
  | `tab:${AppTab}`;

type TourCopy = { title: string; body: string };

export type TourStep = TourCopy & {
  /** The primary tab the step shows; steps without one stay on the previous step's tab. */
  path?: '/explore' | '/prices' | '/tonight' | '/activity' | '/community';
  /** Community section the step needs. */
  section?: 'friends';
  target: TourTargetId;
  /** What the step shows instead when its control is missing, such as before a name is chosen. */
  instead?: TourCopy & { target: TourTargetId };
};

export const APP_TOUR_STEPS: readonly TourStep[] = [
  {
    path: '/explore',
    target: 'search',
    title: 'Find a bar',
    body: 'Search for a bar or use Filters. Tap a bar on the map to see its prices.',
  },
  {
    path: '/prices',
    target: 'price-sort',
    title: 'Compare prices',
    body: 'Every bar’s beer prices in one list. Sort by cheapest or by what is near you.',
  },
  {
    path: '/tonight',
    target: 'tab:tonight',
    title: 'Plan tonight',
    body: 'Add bars as stops for tonight. When you arrive, check in and choose who sees it: only you, friends or your group.',
  },
  {
    target: 'group',
    title: 'Go out together',
    body: 'Start a group for tonight and invite people with a link or QR code. Everyone sees the same stops, says when they are on the way, rates the bars and keeps track of rounds.',
  },
  {
    target: 'route-planner',
    title: 'Plan a route',
    body: 'Choose where you start and finish, how many beer stops you want and how much extra walking is fine. Gaute finds cheap bars spread out along the way. Allow more walking time to fit more stops.',
  },
  {
    path: '/community',
    section: 'friends',
    target: 'manage-friends',
    title: 'Add friends',
    body: 'Share your invite link or QR code from Manage friends. Your friend accepts the invitation to connect.',
    instead: {
      target: 'name-setup',
      title: 'Choose your name',
      body: 'Friends see this name. Save it to add friends, share your status and see who is out.',
    },
  },
  {
    target: 'friends-status',
    title: 'Up for a beer?',
    body: 'Let all your friends know you are up for a beer tonight. It ends with the night, and you can stop sharing at any time.',
  },
  {
    target: 'friends-map',
    title: 'Friends map',
    body: 'See where friends have checked in and where they are heading. Gaute shares check-ins and destinations, never your live location.',
  },
  {
    target: 'community-sections',
    title: 'Routes and Events',
    body: 'Save routes for a night out, and make plans for another day with friends.',
  },
  {
    path: '/activity',
    target: 'tab:activity',
    title: 'Activity',
    body: 'Friends’ check-ins and status updates, and routes your group shares, in one feed.',
  },
  {
    target: 'inbox',
    title: 'Inbox',
    body: 'Invitations to a group or a plan arrive here, where you join or decline. So do replies and updates from friends.',
  },
  {
    target: 'ghost',
    title: 'Ghost',
    body: 'Turn on Ghost to hide tonight’s sharing from friends. Hold it to open privacy settings. What friends have already seen cannot be recalled.',
  },
];

const PRIMARY_PATHS = ['/explore', '/prices', '/tonight', '/activity', '/community'];

/** The tour and its offer appear only on the five primary tabs, never over a detail screen or sheet. */
export function showsAppTour(path: string): boolean {
  return PRIMARY_PATHS.includes(path);
}

/** Whether the saved marker means the tour was already offered. */
export function appTourOffered(saved: unknown): boolean {
  return typeof saved === 'number' && saved >= APP_TOUR_VERSION;
}

/** The step's tab and section: its own, or the latest earlier step's. */
export function tourStepRoute(step: number): { pathname: string; section?: 'friends' } {
  for (let index = step; index >= 0; index--) {
    const found = APP_TOUR_STEPS[index];
    if (found?.path) return { pathname: found.path, section: found.section };
  }
  return { pathname: '/explore' };
}

/** Where Done or Close returns: the tab the tour started on, or Explore. */
export function tourReturnPath(start: string): string {
  return showsAppTour(start) ? start : '/explore';
}

export type TourRect = { x: number; y: number; width: number; height: number };

/**
 * Place the card on the side of the spotlight with more room, so it never
 * covers the control it describes.
 */
export function tourCardPlacement(
  rect: TourRect | undefined,
  windowHeight: number,
): { side: 'above' | 'below' | 'center'; offset: number } {
  if (!rect) return { side: 'center', offset: 0 };
  const below = windowHeight - (rect.y + rect.height);
  return below >= rect.y
    ? { side: 'below', offset: rect.y + rect.height + TOUR_CARD_GAP }
    : { side: 'above', offset: windowHeight - rect.y + TOUR_CARD_GAP };
}

/** Space between the spotlight and the card. */
export const TOUR_CARD_GAP = 14;
/** The spotlight extends this far beyond its control. */
export const TOUR_SPOTLIGHT_PADDING = 6;

/** A measured rect counts only when it is on screen; hidden tabs measure as empty. */
export function visibleTourRect(
  rect: TourRect,
  window: { width: number; height: number },
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x < window.width &&
    rect.y < window.height &&
    rect.x + rect.width > 0 &&
    rect.y + rect.height > 0
  );
}

export type TourTargetNode = {
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
};
type TargetRef = { readonly current: TourTargetNode | null };

const targets = new Map<TourTargetId, Set<TargetRef>>();

/** Register a control the tour can spotlight; returns its cleanup. */
export function registerTourTarget(id: TourTargetId, ref: TargetRef) {
  const set = targets.get(id) ?? new Set();
  set.add(ref);
  targets.set(id, set);
  return () => {
    set.delete(ref);
  };
}

/** Measure the visible instance of a target. Every tab has its own header, so Inbox and Ghost register several. */
export function measureTourTarget(
  id: TourTargetId,
  window: { width: number; height: number },
): Promise<TourRect | undefined> {
  const refs = [...(targets.get(id) ?? [])].flatMap((ref) => (ref.current ? [ref.current] : []));
  return Promise.all(
    refs.map(
      (node) =>
        new Promise<TourRect>((resolve) =>
          node.measureInWindow((x, y, width, height) => resolve({ x, y, width, height })),
        ),
    ),
  ).then((rects) => rects.find((rect) => visibleTourRect(rect, window)));
}

/** Measure a step's control, or its alternative, with the copy that belongs to what was found. */
export async function measureTourStep(
  step: TourStep,
  window: { width: number; height: number },
): Promise<TourCopy & { rect?: TourRect }> {
  const rect = await measureTourTarget(step.target, window);
  if (rect || !step.instead) return { title: step.title, body: step.body, rect };
  const instead = await measureTourTarget(step.instead.target, window);
  return instead
    ? { title: step.instead.title, body: step.instead.body, rect: instead }
    : { title: step.title, body: step.body };
}

type TourState = {
  phase: 'idle' | 'offer' | 'touring';
  step: number;
  /** The tab to return to when the tour ends. */
  start: string;
  offer(): void;
  begin(start: string): void;
  next(): void;
  previous(): void;
  finish(): void;
};

export const useAppTour = create<TourState>((set) => ({
  phase: 'idle',
  step: 0,
  start: '/explore',
  offer: () => set((state) => (state.phase === 'idle' ? { phase: 'offer' } : state)),
  begin: (start) => set({ phase: 'touring', step: 0, start }),
  next: () =>
    set((state) =>
      state.step + 1 < APP_TOUR_STEPS.length
        ? { step: state.step + 1 }
        : { phase: 'idle', step: 0 },
    ),
  previous: () => set((state) => ({ step: Math.max(0, state.step - 1) })),
  finish: () => set({ phase: 'idle', step: 0 }),
}));
