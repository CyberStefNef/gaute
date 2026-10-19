import type { Point } from './types';

export type TerrainKind = 'land' | 'water' | 'bridge' | 'unknown';
export type TerrainSample = { kind: TerrainKind; clearance: number };
export type TerrainCoordinate = { latitude: number; longitude: number };
export type TerrainTile = {
  extent: number;
  water: Point[][][];
  bridges: { lines: Point[][]; halfWidth: number }[];
};

function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)),
  );
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
function inRings(point: Point, rings: Point[][]) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i],
        b = ring[j];
      if (
        a.y > point.y !== b.y > point.y &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      )
        inside = !inside;
    }
  }
  return inside;
}

/** MVT polygons use even/odd rings, preserving islands and holes. Distances are metres. */
export function classifyTerrainTile(
  tile: TerrainTile,
  point: Point,
  metresPerUnit: number,
): TerrainSample {
  const wet = tile.water.some((rings) => inRings(point, rings));
  if (wet) {
    for (const bridge of tile.bridges)
      for (const line of bridge.lines)
        for (let i = 1; i < line.length; i++)
          if (segmentDistance(point, line[i - 1], line[i]) * metresPerUnit <= bridge.halfWidth)
            return { kind: 'bridge', clearance: Infinity };
  }
  let clearance = Infinity;
  for (const rings of tile.water)
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i],
          b = ring[j];
        // Tile clipping edges are not shorelines. Buffered neighbouring tiles
        // describe the same water; never manufacture land at their seam.
        if (
          (a.x <= 0 && b.x <= 0) ||
          (a.x >= tile.extent && b.x >= tile.extent) ||
          (a.y <= 0 && b.y <= 0) ||
          (a.y >= tile.extent && b.y >= tile.extent)
        )
          continue;
        clearance = Math.min(clearance, segmentDistance(point, a, b) * metresPerUnit);
      }
  return { kind: wet ? 'water' : 'land', clearance };
}

/** Spatial and temporal hysteresis keeps shoreline noise from toggling the boat. */
export class TerrainContact {
  afloat = false;
  changedAt = -Infinity;
  private candidate?: { afloat: boolean; since: number };
  update(sample: TerrainSample, now: number, margin = 2) {
    if (sample.kind === 'unknown') {
      this.candidate = undefined;
      return;
    }
    const afloat = sample.kind === 'water';
    if (afloat === this.afloat || (sample.kind !== 'bridge' && sample.clearance < margin)) {
      this.candidate = undefined;
      return;
    }
    if (sample.kind === 'bridge') {
      this.afloat = false;
      this.changedAt = now;
      this.candidate = undefined;
      return;
    }
    if (!this.candidate || this.candidate.afloat !== afloat || now < this.candidate.since)
      this.candidate = { afloat, since: now };
    if (now - this.candidate.since >= (afloat ? 220 : 160)) {
      this.afloat = afloat;
      this.changedAt = now;
      this.candidate = undefined;
    }
  }
}
