import { build } from 'esbuild';

// Metro does not emit MapLibre's separate module worker. Bundle the official
// entry point so Expo can copy it with the other public assets on every platform.
await build({
  entryPoints: ['maplibre-gl/dist/maplibre-gl-worker.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  minify: true,
  outfile: 'public/maplibre-worker.mjs',
});
