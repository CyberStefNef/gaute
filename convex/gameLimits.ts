// Default game contract. Mirrors @gaute/games-sdk/limits, including creator checks.
// Keep the combined code budget below one Convex document with metadata headroom.
// This host constant also works with currently pinned SDK clients: the wire
// protocol is unchanged and its 1 MB host-message limit fits a 256 KB view.
export const GAME_LIMITS = {
  logicBytes: 384 * 1024,
  clientBytes: 768 * 1024,
  codeBytes: 960 * 1024,
  stateBytes: 512 * 1024,
  viewBytes: 256 * 1024,
  payloadBytes: 16 * 1024,
  resultBytes: 4 * 1024,
  memoryBytes: 32 * 1024 * 1024,
  stackBytes: 512 * 1024,
  interrupts: 800,
  maxPlayers: 16,
} as const;
