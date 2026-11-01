export const CITY_MARKER_HEIGHT = 44;
export function cityMarkerWidth(label: string): number {
  return Math.ceil(label.length * 9 + 28);
}

/** Nearby city labels become one zoom target rather than competing for space. */
export function cityMarkerClusters<T extends { id: string; x: number; y: number; width: number }>(
  markers: T[],
  size: { width: number; height: number },
  clusterWidth: (count: number) => number,
) {
  const groups = markers
    .filter(
      (m) =>
        Number.isFinite(m.x) &&
        Number.isFinite(m.y) &&
        m.x >= -m.width / 2 &&
        m.x <= size.width + m.width / 2 &&
        m.y >= -44 &&
        m.y <= size.height + 44,
    )
    .map((m) => ({ members: [m], x: m.x, y: m.y, width: m.width }));
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i],
          b = groups[j];
        if (
          Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 8 &&
          Math.abs(a.y - b.y) < CITY_MARKER_HEIGHT + 8
        ) {
          a.members.push(...b.members);
          a.width = clusterWidth(a.members.length);
          groups.splice(j, 1);
          changed = true;
          break outer;
        }
      }
    }
  }
  return groups;
}

/** Separate city selectors in screen space while retaining their real map coordinates. */
export function cityMarkerOffsets(
  markers: { id: string; x: number; y: number; width: number }[],
  size: { width: number; height: number },
): Record<string, [number, number]> {
  const placed: { x: number; y: number; width: number }[] = [];
  const offsets: Record<string, [number, number]> = {};
  const gap = CITY_MARKER_HEIGHT + 4;
  for (const marker of markers) {
    const half = marker.width / 2;
    if (
      marker.x < -half ||
      marker.x > size.width + half ||
      marker.y < -CITY_MARKER_HEIGHT ||
      marker.y > size.height + CITY_MARKER_HEIGHT
    ) {
      offsets[marker.id] = [0, 0];
      continue;
    }
    const x = Math.max(half, Math.min(size.width - half, marker.x));
    const candidates = [marker.y, ...placed.flatMap((other) => [other.y - gap, other.y + gap])];
    candidates.sort((a, b) => Math.abs(a - marker.y) - Math.abs(b - marker.y));
    const clear = (y: number) =>
      placed.every(
        (other) =>
          Math.abs(x - other.x) >= (marker.width + other.width) / 2 + 4 ||
          Math.abs(y - other.y) >= gap,
      );
    const inside = (y: number) =>
      y >= CITY_MARKER_HEIGHT / 2 && y <= size.height - CITY_MARKER_HEIGHT / 2;
    const y = candidates.find((y) => inside(y) && clear(y)) ?? candidates.find(clear) ?? marker.y;
    placed.push({ x, y, width: marker.width });
    offsets[marker.id] = [x - marker.x, y - marker.y];
  }
  return offsets;
}
