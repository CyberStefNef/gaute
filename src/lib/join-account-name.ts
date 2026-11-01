// Join remains mounted underneath Account. Account navigation can clear the
// browser fragment; retain the invitation until another /join fragment arrives.
export function retainJoinHash(previous: string, pathname: string, hash: string) {
  return pathname.replace(/\/$/, '').endsWith('/join') && hash ? hash : previous;
}
