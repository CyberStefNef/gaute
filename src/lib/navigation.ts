export const TAB_PATHS = {
  map: '/explore',
  list: '/prices',
  tonight: '/tonight',
  community: '/community',
} as const;
/** The buttons in the bar. Prices is Explore's list view and has no button of its own. */
export const TAB_ORDER = ['map', 'tonight', 'community'] as const;
export type AppTab = keyof typeof TAB_PATHS;
export type BarTab = (typeof TAB_ORDER)[number];
export const SHEET_ROUTES = ['filters', 'route', 'invite'] as const;
export type SheetRoute = (typeof SHEET_ROUTES)[number];
export const APP_PATHS = [
  ...Object.values(TAB_PATHS),
  '/activity',
  '/filters',
  '/route',
  '/invite',
  '/account',
  '/my-data',
  '/identity-settings',
  '/identity-transfer',
  '/identity-merge',
  '/group',
  '/groups',
  '/group-safety',
  '/games',
  '/game',
  '/play',
  '/settings',
  '/offline-maps',
  '/notifications',
  '/queue-map',
  '/scan',
  '/join',
  '/manage-friends',
  '/ask-friends',
  '/calendar',
  '/calendar-settings',
  '/friend-invite',
  '/event-invite',
  '/social-history',
  '/social-inbox',
  '/social-notifications',
  '/social-map',
  '/friend-places',
  '/friends',
  '/popular-places',
  '/social-safety',
] as const;
export const APP_PATH_PATTERN = new RegExp(
  `^(?:/|(?:${APP_PATHS.join('|')}|/(?:venue|event)/[^/]+)/?)$`,
);
export function isAppPath(path: string) {
  return APP_PATH_PATTERN.test(path);
}
/** A plain primary click; browsers keep modified clicks for new tabs and windows. */
export function plainClick(event: {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  button?: number;
}) {
  return (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    (event.button == null || event.button === 0)
  );
}
export function tabForPath(path: string): AppTab | undefined {
  return (Object.keys(TAB_PATHS) as AppTab[]).find((key) => TAB_PATHS[key] === path);
}
export function sheetForPath(path: string): SheetRoute | undefined {
  return SHEET_ROUTES.find((key) => path === '/' + key);
}

/** A screen's home section, distinct from the router's canonical tab routes. */
export function primaryTabForPath(path: string, mode?: string): BarTab | undefined {
  const canonical = tabForPath(path);
  // The price list is Explore's other view.
  if (canonical) return canonical === 'list' ? 'map' : canonical;
  if (path === '/social-map') return mode === 'mine' ? undefined : 'community';
  if (
    [
      '/activity',
      '/social-inbox',
      '/social-notifications',
      '/friend-places',
      '/friends',
      '/manage-friends',
      '/friend-invite',
      '/social-safety',
    ].includes(path)
  )
    return 'community';
  if (
    path.startsWith('/event/') ||
    ['/ask-friends', '/event-invite', '/calendar', '/calendar-settings'].includes(path)
  )
    return 'community';
  if (
    [
      '/notifications',
      '/queue-map',
      '/group',
      '/groups',
      '/group-safety',
      '/games',
      '/game',
      '/play',
      '/join',
      '/scan',
    ].includes(path)
  )
    return 'tonight';
  if (path.startsWith('/venue/') || path === '/popular-places') return 'map';
  return undefined;
}

export function screenParentPath(path: string, mode?: string): string {
  if (path === '/calendar-settings') return '/calendar';
  if (path.startsWith('/event/') || ['/calendar', '/ask-friends', '/event-invite'].includes(path))
    return '/community?section=activity';
  if (path === '/offline-maps') return '/settings';
  if (path === '/groups') return '/group';
  if (path === '/game' || path === '/play') return '/games';
  if (path === '/group-safety' || path === '/notifications') return '/group';
  if (
    path === '/settings' ||
    path === '/identity-settings' ||
    path === '/my-data' ||
    path === '/social-history' ||
    (path === '/social-map' && mode === 'mine')
  )
    return '/account';
  if (path === '/identity-transfer' || path === '/identity-merge') return '/identity-settings';
  if (path === '/social-notifications') return '/social-inbox';
  const section = primaryTabForPath(path, mode);
  return section ? TAB_PATHS[section] : '/explore';
}

export type NavigationRoute = {
  key?: string;
  name: string;
  params?: Readonly<object>;
  state?: { index?: number; routes: readonly NavigationRoute[] };
};

/** Pathname and navigator state can commit on different renders. Never attach a
 * resource's provenance to a stale stack key while that transition is pending. */
// Expo's root includes an implementation wrapper above the application stack.
// Stop at our tab group, not the nested selected tab's leaf.
export function applicationRoute(route: NavigationRoute | undefined) {
  while (route?.state && route.name !== '(tabs)')
    route = route.state.routes[route.state.index ?? 0];
  return route;
}

export function primaryNavigationEntry(
  path: string,
  selected: NavigationRoute | undefined,
  mode?: string,
): { key: string; path: string; mode?: string } | undefined {
  const route = applicationRoute(selected);
  if (!route?.key) return undefined;
  const resource = /^\/(venue|event)\/([^/]+)\/?$/.exec(path);
  if (resource) {
    const id = (route.params as { id?: string } | undefined)?.id;
    if (route.name !== `${resource[1]}/[id]` || id !== decodeURIComponent(resource[2]))
      return undefined;
  } else if (tabForPath(path)) {
    if (route.name !== '(tabs)') return undefined;
  } else if (route.name !== path.slice(1)) return undefined;
  return { key: route.key, path, mode };
}

export type PrimaryNavigationSelection = {
  key: string;
  path: string;
  mode?: string;
  selected: BarTab | undefined;
  details: Record<string, BarTab | null>;
};

/** Pure transition: a shared detail belongs to its entry section, including Back. */
export function primaryNavigationSelection(
  previous: PrimaryNavigationSelection | undefined,
  entry: { key: string; path: string; mode?: string },
): PrimaryNavigationSelection {
  const resource = /^\/(venue|event)\/[^/]+\/?$/.test(entry.path);
  let selected = primaryTabForPath(entry.path, entry.mode);
  let details = previous?.details ?? {};
  if (sheetForPath(entry.path)) selected = previous?.selected;
  else if (resource) {
    if (Object.hasOwn(details, entry.key)) selected = details[entry.key] ?? undefined;
    else {
      if (previous && previous.path !== '/') selected = previous.selected;
      details = { ...details, [entry.key]: selected ?? null };
    }
  }
  return { ...entry, selected, details };
}
