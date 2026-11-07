import type { SurfaceRegistry } from '@gaute/companion-engine';
import { readDOMSurfaces } from '@gaute/companion-engine/web';

export async function readGauteSurfaces(registry: SurfaceRegistry, scope: string) {
  const native = await registry.read(scope);
  // Look up only this scope's root instead of collecting every scope in the
  // document, which includes the retained DOM of screens hidden by the stack.
  const root = document.querySelector<HTMLElement>(`[data-companion-scope="${CSS.escape(scope)}"]`);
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
