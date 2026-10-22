import { VectorTerrainProvider } from '@gaute/companion-engine/terrain';
import { offlineMaps } from './offline-maps';
import { CITIES, CITY_IDS, cityAtPosition, getCitiesRevision } from './cities';

// One lazy cache survives map remounts and tab switches. Requests never gate UI.
export const gauteTerrain = new VectorTerrainProvider({
  sourceKey: () => {
    const state = offlineMaps.getSnapshot();
    return JSON.stringify([getCitiesRevision(), state.manifest?.version, state.cities]);
  },
  async tile(z, x, y, signal) {
    const longitude = ((x + 0.5) / 2 ** z) * 360 - 180;
    const latitude =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z))) * 180) / Math.PI;
    const id =
      cityAtPosition({ latitude, longitude })?.id ??
      CITY_IDS.find((id) => {
        const [west, south, east, north] = CITIES[id].bounds;
        return (
          longitude >= west - 0.1 &&
          longitude <= east + 0.1 &&
          latitude >= south - 0.1 &&
          latitude <= north + 0.1
        );
      });
    if (!id) return undefined;
    const tile = await offlineMaps.archive(id)?.getZxy(z, x, y, signal);
    return tile && new Uint8Array(tile.data);
  },
});
