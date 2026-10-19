import type { SurfaceRegistry } from '@gaute/companion-engine';
import { readDOMSurfaces } from '@gaute/companion-engine/web';

export async function readGauteSurfaces(registry: SurfaceRegistry, scope: string) {
  const native = await registry.read(scope);
  const root = [...document.querySelectorAll<HTMLElement>('[data-companion-scope]')].find(
    (node) => node.dataset.companionScope === scope,
  );
  const dom = (root ? readDOMSurfaces(root) : []).filter(
    (candidate) =>
      !native.some(
        ({ rect }) =>
          Math.abs(rect.left - candidate.rect.left) < 3 &&
          Math.abs(rect.top - candidate.rect.top) < 3,
      ),
  );
  return [...native, ...dom];
}
