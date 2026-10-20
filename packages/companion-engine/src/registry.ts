import { validRect } from './geometry';
import type { MeasuredSurface, ScrollSource, SurfaceSource } from './types';

/** Measurements may arrive after their content has scrolled on the UI thread. */
export function rebaseScrollSurfaces(
  surfaces: readonly MeasuredSurface[],
  snapshotOffsets?: ReadonlyMap<object, number>,
): MeasuredSurface[] {
  const offsets = new Map(snapshotOffsets);
  return surfaces.map((surface) => {
    const binding = surface.scroll;
    if (!binding) return surface;
    let offset = offsets.get(binding.offset);
    if (offset === undefined) {
      offset = binding.offset.get();
      offsets.set(binding.offset, offset);
    }
    const shift = offset - binding.baseline;
    return {
      ...surface,
      rect: {
        ...surface.rect,
        top: surface.rect.top - shift,
        bottom: surface.rect.bottom - shift,
      },
      scroll: { ...binding, baseline: offset },
    };
  });
}

/** Native measurement can fail or never call back. Bound it, and discard unmounted sources. */
export class SurfaceRegistry {
  private sources = new Set<SurfaceSource>();
  private scrolls = new Map<string, Set<ScrollSource>>();
  private version = 0;
  private listeners = new Set<() => void>();
  getVersion = () => this.version;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  invalidate = () => {
    this.version++;
    for (const listener of this.listeners) listener();
  };
  registerScroll(scope: string, source: ScrollSource) {
    const sources = this.scrolls.get(scope) ?? new Set<ScrollSource>();
    this.scrolls.set(scope, sources);
    sources.add(source);
    this.invalidate();
    return () => {
      if (!sources.delete(source)) return;
      if (!sources.size) this.scrolls.delete(scope);
      this.invalidate();
    };
  }
  getScroll(scope: string): ScrollSource | undefined {
    return [...(this.scrolls.get(scope) ?? [])].at(-1);
  }
  register(source: SurfaceSource) {
    this.sources.add(source);
    this.invalidate();
    return () => {
      this.sources.delete(source);
      this.invalidate();
    };
  }
  async read(scope: string, timeoutMs = 180): Promise<MeasuredSurface[]> {
    // Virtualized lists already bound mounted views. Insertion-order truncation
    // starves the visible controls near the bottom of a long list.
    const sources = [...this.sources].filter((source) => source.scope() === scope);
    const batches = new Map<NonNullable<SurfaceSource['batch']>, SurfaceSource[]>();
    for (const source of sources) {
      if (!source.batch) continue;
      const group = batches.get(source.batch) ?? [];
      group.push(source);
      batches.set(source.batch, group);
    }
    const batchResults = new Map(
      [...batches].map(([measure, group]) => [
        measure,
        Promise.resolve().then(() => measure(group)),
      ]),
    );
    const result = await Promise.allSettled(
      sources.map(async (source) => {
        const batch = source.batch;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const value = await Promise.race([
            batch
              ? batchResults
                  .get(batch)!
                  .then((values) => values[batches.get(batch)!.indexOf(source)])
              : Promise.resolve().then(() => source.measure()),
            new Promise<undefined>((resolve) => {
              timer = setTimeout(() => resolve(undefined), timeoutMs);
            }),
          ]);
          return this.sources.has(source) &&
            source.scope() === scope &&
            value &&
            validRect(value.rect)
            ? value
            : undefined;
        } finally {
          clearTimeout(timer);
        }
      }),
    );
    const measured = result.flatMap((item) =>
      item.status === 'fulfilled' && item.value ? [item.value] : [],
    );
    // Explicit semantics win over the generic Card registered at the same edge.
    const unique: MeasuredSurface[] = [];
    for (const surface of measured.sort((a, b) => Number(!!b.label) - Number(!!a.label))) {
      if (
        !unique.some(
          ({ rect }) =>
            Math.abs(rect.left - surface.rect.left) < 2 &&
            Math.abs(rect.right - surface.rect.right) < 2 &&
            Math.abs(rect.top - surface.rect.top) < 2,
        )
      )
        unique.push(surface);
    }
    return unique;
  }
}
