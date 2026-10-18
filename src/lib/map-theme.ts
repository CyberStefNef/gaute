function mapStyle(dark: boolean) {
  return {
    version: 8 as const,
    sources: {
      base: {
        type: 'raster' as const,
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: { 'background-color': dark ? '#151019' : '#FAF8FC' },
      },
      {
        id: 'base',
        type: 'raster' as const,
        source: 'base',
        paint: dark
          ? {
              'raster-brightness-min': 0.85,
              'raster-brightness-max': 0.12,
              'raster-saturation': -0.5,
              'raster-hue-rotate': 180,
            }
          : {},
      },
    ],
  };
}
export const MAP_STYLES = { light: mapStyle(false), dark: mapStyle(true) };
