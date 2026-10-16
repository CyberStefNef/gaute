import { perHalf, type Venue, type Offer } from "./domain";
export type MapPoint = { venue: Venue; offer: Offer };
export type Bounds = [number, number, number, number];

// Keep price labels apart in screen space, including across grid boundaries.
// The selected venue anchors its group; other groups retain the cheapest offer.
export function groupMapPoints(
  points: MapPoint[],
  zoom: number,
  selected?: string,
  bounds?: Bounds,
) {
  type Group = { point: MapPoint; count: number; x: number; y: number };
  const cells = new Map<string, Group[]>();
  const groups: Group[] = [];
  const scale = 512 * 2 ** zoom;
  const width = 66,
    height = 50;
  const marginX = bounds ? (bounds[2] - bounds[0]) * 0.2 : 0;
  const marginY = bounds ? (bounds[3] - bounds[1]) * 0.2 : 0;
  const sorted = [...points].sort(
    (a, b) =>
      Number(b.venue.id === selected) - Number(a.venue.id === selected) ||
      perHalf(a.offer) - perHalf(b.offer),
  );
  for (const point of sorted) {
    const lat = point.venue.latitude,
      lon = point.venue.longitude;
    if (
      lat === null ||
      lon === null ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon)
    )
      continue;
    if (
      bounds &&
      (lon < bounds[0] - marginX ||
        lon > bounds[2] + marginX ||
        lat < bounds[1] - marginY ||
        lat > bounds[3] + marginY)
    )
      continue;
    const sine = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
    const x = ((lon + 180) / 360) * scale;
    const y = (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * scale;
    const column = Math.floor(x / width),
      row = Math.floor(y / height);
    let nearby: Group | undefined;
    for (let dx = -1; dx <= 1 && !nearby; dx++) {
      for (let dy = -1; dy <= 1 && !nearby; dy++) {
        nearby = cells
          .get(`${column + dx}:${row + dy}`)
          ?.find(
            (group) =>
              Math.abs(group.x - x) < width && Math.abs(group.y - y) < height,
          );
      }
    }
    if (nearby) nearby.count++;
    else {
      const group = { point, count: 1, x, y };
      groups.push(group);
      const key = `${column}:${row}`;
      cells.set(key, [...(cells.get(key) ?? []), group]);
    }
  }
  return groups
    .sort(
      (a, b) =>
        Number(a.point.venue.id === selected) -
        Number(b.point.venue.id === selected),
    )
    .map(({ point, count }) => ({ point, count }));
}
