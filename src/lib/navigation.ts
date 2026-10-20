export const TAB_PATHS = { map: '/explore', list: '/prices', tonight: '/tonight' } as const;
export type AppTab = keyof typeof TAB_PATHS;
export const SHEET_ROUTES = ['filters', 'route', 'invite'] as const;
export type SheetRoute = (typeof SHEET_ROUTES)[number];
export const APP_PATHS = [
  ...Object.values(TAB_PATHS),
  '/filters',
  '/route',
  '/invite',
  '/account',
  '/group-safety',
  '/settings',
  '/notifications',
  '/queue-map',
  '/scan',
  '/join',
] as const;
export const APP_PATH_PATTERN = new RegExp(`^(?:/|(?:${APP_PATHS.join('|')}|/venue/[^/]+)/?)$`);
export function isAppPath(path: string) {
  return APP_PATH_PATTERN.test(path);
}
export function tabForPath(path: string): AppTab | undefined {
  return (Object.keys(TAB_PATHS) as AppTab[]).find((key) => TAB_PATHS[key] === path);
}
export function sheetForPath(path: string): SheetRoute | undefined {
  return SHEET_ROUTES.find((key) => path === '/' + key);
}
