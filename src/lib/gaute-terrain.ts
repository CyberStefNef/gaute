import { VectorTerrainProvider } from '@gaute/companion-engine/terrain';
import { offlineMaps } from './offline-maps';
import { CITIES, CITY_IDS, cityAtPosition, getCitiesRevision } from './cities';

// One lazy cache survives map remounts and tab switches. Requests never gate UI.
export const gauteTerrain = new VectorTerrainProvider({
  sourceKey: () => {
    const state = offlineMaps.getSnapshot();
    return JSON.stringify([
      getCitiesRevision(),
      state.online,
      state.manifest?.version,
      state.cities,
    ]);
  },
  async tile(z, x, y, signal) {
    const n = 2 ** z;
    const tileLatitude = (row: number) =>
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
    const longitude = ((x + 0.5) / n) * 360 - 180;
    const latitude = tileLatitude(y + 0.5);
    const west = (x / n) * 360 - 180,
      east = ((x + 1) / n) * 360 - 180;
    const north = tileLatitude(y),
      south = tileLatitude(y + 1);
    const preferred = cityAtPosition({ latitude, longitude })?.id;
    const state = offlineMaps.getSnapshot();
    const cities = CITY_IDS.filter((id) => {
      const bounds = CITIES[id].bounds;
      return (
        (state.online || !!state.cities[id]) &&
        west <= bounds[2] &&
        east >= bounds[0] &&
        south <= bounds[3] &&
        north >= bounds[1]
      );
    }).sort((a, b) => Number(b === preferred) - Number(a === preferred));
    for (const id of cities) {
      try {
        const tile = await offlineMaps.archive(id)?.getZxy(z, x, y, signal);
        if (tile) return new Uint8Array(tile.data);
      } catch {
        signal.throwIfAborted();
        // An overlapping saved city can still describe the same terrain.
      }
    }
    return undefined;
  },
});
