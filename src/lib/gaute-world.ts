import type { SurfaceRegistry } from '@gaute/companion-engine';

export function readGauteSurfaces(registry: SurfaceRegistry, scope: string) {
  return registry.read(scope);
}
