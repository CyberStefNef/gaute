import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { clientCatalogueInBackground, emptyCatalogue } from './client-catalogue';
import { parseJsonInBackground } from './cooperative-json';
import { runSteps, shareSteps } from './cooperative-work';
import type { BeerType, Catalogue } from './domain';
import { CATALOGUE_CURRENCIES, CITY_IDS, installCatalogueCities, type CityId } from './cities';
import { compareText } from './sort-text';

export const catalogueQueryKey = ['catalogue'] as const;
/** Whole-world cache written by earlier versions; read only to migrate offline installs. */
export const LEGACY_CATALOGUE_KEY = 'catalogue';
export const cityCatalogueKey = (city: CityId) => `catalogue:v2:${city}`;
const SUPPORTED_CURRENCIES = CATALOGUE_CURRENCIES.join(',');

function deferCatalogueWrite() {
  return new Promise<void>((resolve) => {
    if (typeof globalThis.requestIdleCallback === 'function')
      globalThis.requestIdleCallback(() => resolve(), { timeout: 1000 });
    else setTimeout(resolve, 0);
  });
}

export class CatalogueWriter<T = Catalogue> {
  private pending = Promise.resolve();

  constructor(
    private readonly write: (value: T) => Promise<void>,
    private readonly defer: () => Promise<void> = deferCatalogueWrite,
  ) {}

  // Refreshes can finish while an earlier offline write is pending.
  // Keep their order so an older response cannot overwrite a newer one.
  save = (value: T) => {
    this.pending = this.pending
      .catch(() => {})
      .then(async () => {
        // JSON encoding still runs on JS even with async SQLite. Give rendering
        // and input a turn before starting that work, with a bounded idle wait.
        await this.defer();
        await this.write(value);
      });
    return this.pending;
  };
}

/** Merge per-city beer vocabularies: same ids, union of their menu labels. */
export function mergeBeerTypes(lists: readonly (readonly BeerType[] | undefined)[]): BeerType[] {
  const merged = new Map<string, { name: string; aliases: Set<string> }>();
  for (const list of lists)
    for (const beer of list ?? []) {
      const entry = merged.get(beer.id) ?? { name: beer.name, aliases: new Set<string>() };
      for (const alias of beer.aliases) entry.aliases.add(alias);
      merged.set(beer.id, entry);
    }
  return [...merged]
    .map(([id, { name, aliases }]) => ({
      id,
      name,
      aliases: [...aliases].filter((alias) => alias !== name).sort(),
    }))
    .sort((a, b) => compareText(a.name, b.name));
}

type Packet = {
  city: CityId;
  catalogue: Catalogue;
  etag?: string;
  /** Offline copy of exactly this packet; `failed` is retried on the next unchanged refresh. */
  save?: 'saving' | 'saved' | 'failed';
};
// Venues stay a top-level array so native storage can encode it in slices.
type SavedCity = Partial<Omit<Catalogue, 'venues'>> & {
  version: 2;
  city: CityId;
  currencies: string;
  etag?: string;
  venues: unknown[] | null;
};
export type CatalogueRequest = { cities: string; etag?: string; background: boolean };
export type CityCatalogueDeps = {
  request: (request: CatalogueRequest, signal: AbortSignal) => Promise<Response>;
  read: (key: string) => Promise<unknown>;
  write: (key: string, value: unknown) => Promise<void>;
  /** The city to load first before anything selects one, e.g. the saved city. */
  initialCity?: () => Promise<CityId | null | undefined>;
  /** Spare time between background cities. */
  idle?: () => Promise<void>;
  defer?: () => Promise<void>;
  /** Offline storage outcome, reported apart from network results. */
  saved?: (error?: unknown) => void;
  timeoutMs?: number;
};

/** What the loader is doing, separate from the prices it publishes. */
export type CatalogueLoadStatus = {
  /** Saved or network work that can still add or confirm prices is running. */
  working: boolean;
  /** Covered cities that have no prices on this device yet. */
  missing: readonly CityId[];
  /** Cities whose latest refresh failed. Saved prices for them may still show. */
  failed: readonly CityId[];
  /** The city loaded first, usually the selected one, once known. */
  priority?: CityId;
  /** The network confirmed the priority city's prices during this session. */
  prioritySynced: boolean;
};
const IDLE_STATUS: CatalogueLoadStatus = {
  working: false,
  missing: [],
  failed: [],
  prioritySynced: false,
};

const backgroundIdle = () =>
  new Promise<void>((resolve) => {
    if (typeof globalThis.requestIdleCallback === 'function')
      globalThis.requestIdleCallback(() => resolve(), { timeout: 2000 });
    else setTimeout(resolve, 250);
  });

class UnknownCityError extends Error {}

// Storage normally answers in milliseconds; a stuck read must not hold back the network.
const STORAGE_PATIENCE_MS = 300;

/**
 * Local-first catalogue loading, one city at a time.
 *
 * The selected city is restored from its own cache, refreshed with its own
 * validator and published before any other city is requested. The remaining
 * cities follow in the background, one at a time, so a slow or large city never
 * delays prices elsewhere. Each city packet replaces only that city: a partial
 * response cannot remove other cities, while removals and corrections inside a
 * city still win. City coverage follows the newest network metadata.
 *
 * Saved cities are restored without the network, the selected one first, so an
 * offline start can still search, plan and open links in every saved city.
 */
export class CityCatalogues {
  private packets = new Map<CityId, Packet>();
  private loads = new Map<CityId, Promise<Packet | undefined>>();
  private records = new Map<CityId, Promise<SavedCity | undefined>>();
  private restores = new Map<CityId, Promise<void>>();
  /** Saved cities being read and validated right now. */
  private restoring = new Set<Promise<void>>();
  private savedRun?: Promise<void>;
  /** City whose network response currently defines coverage and metadata. */
  private coverage?: Catalogue;
  private coverageFromNetwork = false;
  private snapshot: Catalogue = emptyCatalogue;
  private listeners = new Set<() => void>();
  private statusListeners = new Set<() => void>();
  private loadStatus = IDLE_STATUS;
  private priority?: CityId;
  private initial?: Promise<CityId>;
  private cycle = 0;
  /** Last refresh cycle in which each city was confirmed. */
  private refreshed = new Map<CityId, number>();
  /** Cities whose latest network attempt failed, and in which cycle. */
  private failures = new Map<CityId, number>();
  /** Cities to request as soon as the network refresh starts, e.g. a linked venue. */
  private urgent = new Set<CityId>();
  private backgroundRun?: Promise<void>;
  private backgroundAgain = false;
  private legacy?: Promise<void>;
  private legacyCleared = false;
  private persisted = new Set<CityId>();
  private saveErrors = new Map<CityId, unknown>();
  private writer: CatalogueWriter<[string, unknown]>;
  private storagePatience = STORAGE_PATIENCE_MS;
  /** Time of the latest network confirmation; 0 while only saved prices are shown. */
  syncedAt = 0;

  constructor(private readonly deps: CityCatalogueDeps) {
    this.writer = new CatalogueWriter(([key, value]) => deps.write(key, value), deps.defer);
  }

  get catalogue() {
    return this.snapshot;
  }
  /** Every city in the current coverage has prices loaded. */
  get complete() {
    const cities = this.coverage?.cities;
    return !!cities && cities.every((city) => this.packets.has(city.id));
  }
  /** Prices: every saved, selected and background city as it is published. */
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  /** Loading progress and failures; unchanged prices do not notify here. */
  subscribeStatus = (listener: () => void) => {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  };
  getStatus = () => this.loadStatus;

  /** Make a city the next and most important one to load. */
  prioritize(city: CityId) {
    if (this.priority === city) return;
    this.priority = city;
    this.updateStatus();
    // Query pauses network refreshes offline, but cached destinations still open.
    void this.restore(city);
    if (this.cycle === 0) return;
    // A selection must not wait behind background cities.
    if ((this.refreshed.get(city) ?? 0) < this.cycle)
      void this.load(city, false).catch(() => this.restoreLegacy());
  }

  /** Load a city now without selecting it, e.g. for a linked venue elsewhere. */
  async ensure(city: CityId) {
    const restored = this.restore(city);
    if (this.cycle === 0) {
      // No refresh has started yet (startup, or offline). Request this city
      // together with the selected one once it does, never behind the queue.
      if (!this.refreshed.has(city)) this.urgent.add(city);
      await restored;
      return;
    }
    if (this.packets.has(city)) return;
    if ((this.refreshed.get(city) ?? 0) < this.cycle)
      await this.load(city, false).catch(() => this.restoreLegacy());
  }

  /**
   * Show saved prices without any network: the selected city first, then every
   * other saved city one at a time in spare moments. Resolves once the selected
   * city is shown; `settled` also waits for the rest.
   */
  async restoreSaved() {
    const city = await this.priorityCity();
    await this.restore(city);
    if (!this.packets.has(city)) await this.restoreLegacy();
    void this.restoreRest();
  }

  /**
   * Refresh the selected city and return once it is usable. Other cities refresh
   * in the background; `all` waits for them too (manual refresh, deep links).
   */
  async refresh({ all = false }: { all?: boolean } = {}): Promise<Catalogue> {
    this.cycle++;
    const city = await this.priorityCity();
    void this.restore(city);
    for (const linked of this.urgent)
      if (linked !== city) void this.load(linked, false).catch(() => this.restoreLegacy());
    this.urgent.clear();
    try {
      await this.load(city, false);
    } catch (error) {
      if (!(error instanceof UnknownCityError)) {
        // Saved prices publish when storage answers; the failure is reported now.
        void this.restore(city).then(() =>
          this.packets.has(city) ? undefined : this.restoreLegacy(),
        );
        this.startBackground();
        throw error;
      }
      // The saved city is no longer published. Load coverage, then continue.
      try {
        await this.loadEverything();
      } catch (failure) {
        this.fail(city, this.cycle);
        throw failure;
      }
    }
    const background = this.startBackground();
    if (all) await background;
    return this.snapshot;
  }

  /** The current snapshot once every started load and background city finished. */
  async settled(): Promise<Catalogue> {
    await this.legacy;
    // Restored cities can reveal coverage and start more background work.
    while (this.backgroundRun || this.savedRun || this.loads.size || this.restoring.size)
      await Promise.allSettled([
        this.backgroundRun,
        this.savedRun,
        ...this.loads.values(),
        ...this.restoring,
      ]);
    return this.snapshot;
  }

  private async priorityCity(): Promise<CityId> {
    if (this.priority) return this.priority;
    this.initial ??= (async () => {
      // A slow settings read must not hold back the first prices.
      const saved = await this.bounded(
        this.deps.initialCity?.().catch(() => undefined) ?? Promise.resolve(undefined),
      );
      return saved || this.coverage?.cities?.[0]?.id || 'oslo';
    })();
    const city = await this.initial;
    // The saved city leads until something selects another one.
    if (!this.priority) {
      this.priority = city;
      this.updateStatus();
    }
    return this.priority;
  }

  /** Wait briefly for storage; after one read actually times out, stop waiting for it. */
  private bounded<T>(value: Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        this.storagePatience = 0;
        resolve(undefined);
      }, this.storagePatience);
    });
    // A read that answers in time cancels its timer, so it can never count as stuck.
    return Promise.race([value, timeout]).finally(() => clearTimeout(timer));
  }

  private record(city: CityId) {
    let record = this.records.get(city);
    if (!record) {
      record = this.deps
        .read(cityCatalogueKey(city))
        .then((value) => {
          const saved = value as SavedCity | null;
          return saved?.version === 2 && saved.city === city && Array.isArray(saved.venues)
            ? saved
            : undefined;
        })
        .catch(() => undefined);
      this.records.set(city, record);
    }
    return record;
  }

  private restore(city: CityId) {
    let restore = this.restores.get(city);
    if (!restore) {
      restore = (async () => {
        const saved = await this.record(city);
        if (!saved || this.packets.has(city)) return;
        try {
          const {
            version: _version,
            city: _city,
            currencies: _currencies,
            etag: _etag,
            ...raw
          } = saved;
          const catalogue = await this.validate(city, raw);
          // Keep only the validator; the validated packet replaces the raw record.
          this.records.set(city, Promise.resolve({ ...saved, venues: null }));
          if (this.packets.has(city)) return;
          this.persisted.add(city);
          this.accept(
            {
              city,
              catalogue,
              etag: saved.currencies === SUPPORTED_CURRENCIES ? saved.etag : undefined,
              save: 'saved',
            },
            false,
          );
        } catch {
          // A damaged or outdated record is ignored; the network replaces it.
        }
      })();
      const running = restore.finally(() => {
        this.restoring.delete(running);
        this.updateStatus();
      });
      this.restoring.add(running);
      this.restores.set(city, restore);
      this.updateStatus();
    }
    return restore;
  }

  /** Every other saved city, one at a time, after the selected one. */
  private restoreRest() {
    this.savedRun ??= (async () => {
      const idle = this.deps.idle ?? backgroundIdle;
      const tried = new Set<CityId>();
      for (;;) {
        // Saved metadata names the covered cities; before any is known, try
        // the cities this version ships with.
        const city = (this.coverage?.cities?.map((row) => row.id) ?? CITY_IDS).find(
          (id) => !tried.has(id) && !this.packets.has(id),
        );
        if (!city) break;
        tried.add(city);
        await idle();
        await this.restore(city);
      }
    })().finally(() => {
      this.savedRun = undefined;
      this.updateStatus();
    });
    this.updateStatus();
    return this.savedRun;
  }

  /** One request per city at a time; later callers share it. */
  private load(city: CityId, background: boolean): Promise<Packet | undefined> {
    const existing = this.loads.get(city);
    if (existing) return existing;
    const cycle = this.cycle;
    const load: Promise<Packet | undefined> = this.fetchCity(city, background)
      .catch((error: unknown) => {
        // An unpublished city is not a failure; coverage decides what happens to it.
        if (!(error instanceof UnknownCityError)) this.fail(city, cycle);
        throw error;
      })
      .finally(() => {
        if (this.loads.get(city) === load) this.loads.delete(city);
        this.updateStatus();
      });
    this.loads.set(city, load);
    this.updateStatus();
    return load;
  }

  private fail(city: CityId, cycle: number) {
    this.failures.set(city, Math.max(cycle, this.failures.get(city) ?? 0));
    this.updateStatus();
  }

  private signal() {
    return AbortSignal.timeout(this.deps.timeoutMs ?? 15000);
  }

  private async fetchCity(
    city: CityId,
    background: boolean,
    conditional = true,
  ): Promise<Packet | undefined> {
    const cycle = this.cycle;
    const known = this.packets.get(city);
    const saved = conditional && !known ? await this.bounded(this.record(city)) : undefined;
    const etag = !conditional
      ? undefined
      : known
        ? known.etag
        : saved?.currencies === SUPPORTED_CURRENCIES
          ? saved.etag
          : undefined;
    const signal = this.signal();
    const response = await this.deps.request({ cities: city, etag, background }, signal);
    if (response.status === 304) {
      await this.restore(city);
      const current = this.packets.get(city);
      if (!current) return this.fetchCity(city, background, false);
      // An earlier offline save failed: the unchanged prices still need their copy.
      if (current.save === 'failed') this.persist(current);
      this.markRefreshed(city, cycle);
      this.syncedAt = Date.now();
      this.notify();
      return current;
    }
    if (response.status === 400) throw new UnknownCityError('Unknown city');
    if (!response.ok) throw new Error('Catalogue unavailable');
    const decoded = await parseJsonInBackground(await response.text(), signal);
    const validated = await this.validate(city, decoded, signal);
    const previous = this.packets.get(city)?.catalogue;
    // Keep unchanged venues identical so rendered rows and memoized work survive.
    const catalogue = await runSteps<Catalogue>(shareSteps(previous, validated), signal);
    const packet: Packet = { city, catalogue, etag: response.headers.get('ETag') ?? undefined };
    this.markRefreshed(city, cycle);
    this.syncedAt = Date.now();
    this.accept(packet, true);
    this.persist(packet);
    return packet;
  }

  private markRefreshed(city: CityId, cycle: number) {
    this.refreshed.set(city, Math.max(cycle, this.refreshed.get(city) ?? 0));
    this.failures.delete(city);
    this.updateStatus();
  }

  private async validate(city: CityId, value: unknown, signal?: AbortSignal) {
    const catalogue = await clientCatalogueInBackground(value, signal);
    if (catalogue.venues.some((venue) => venue.city !== city))
      throw new Error('Invalid catalogue venue city');
    return catalogue;
  }

  /** The saved city is gone or unknown: one whole packet, split per city. */
  private async loadEverything() {
    const signal = this.signal();
    const response = await this.deps.request(
      { cities: 'all', etag: undefined, background: false },
      signal,
    );
    if (!response.ok) throw new Error('Catalogue unavailable');
    const catalogue = await clientCatalogueInBackground(
      await parseJsonInBackground(await response.text(), signal),
      signal,
    );
    this.syncedAt = Date.now();
    const packets = this.split(catalogue);
    for (const packet of packets) this.markRefreshed(packet.city, this.cycle);
    if (this.priority === undefined || !packets.some((packet) => packet.city === this.priority))
      this.priority = catalogue.cities?.[0]?.id ?? this.priority;
    this.accept(packets, true);
    for (const packet of packets) this.persist(packet);
  }

  private split(catalogue: Catalogue): Packet[] {
    const venues = new Map<CityId, Catalogue['venues']>();
    for (const city of catalogue.cities ?? []) venues.set(city.id, []);
    for (const venue of catalogue.venues) venues.get(venue.city!)?.push(venue);
    return [...venues].map(([city, rows]) => ({ city, catalogue: { ...catalogue, venues: rows } }));
  }

  /** Earlier versions saved every city in one record; use it only to fill gaps. */
  private restoreLegacy() {
    this.legacy ??= (async () => {
      try {
        const value = await this.deps.read(LEGACY_CATALOGUE_KEY);
        if (!value) return;
        const catalogue = await clientCatalogueInBackground(value);
        const missing = this.split(catalogue).filter((packet) => !this.packets.has(packet.city));
        if (!missing.length) return;
        this.accept(missing, false);
        for (const packet of missing) this.persist(packet);
      } catch {
        // Saved data from an older version may be unusable; the network replaces it.
      }
    })();
    return this.legacy;
  }

  private startBackground() {
    if (this.backgroundRun) {
      this.backgroundAgain = true;
      return this.backgroundRun;
    }
    const run = (async () => {
      const idle = this.deps.idle ?? backgroundIdle;
      do {
        this.backgroundAgain = false;
        const cycle = this.cycle;
        // Cities still due in this cycle: not confirmed, not failed, not already loading.
        const next = () =>
          this.coverage?.cities
            ?.map((row) => row.id)
            .find(
              (id) =>
                (this.refreshed.get(id) ?? 0) < cycle &&
                this.failures.get(id) !== cycle &&
                !this.loads.has(id),
            );
        while (next()) {
          await idle();
          // A newer refresh started meanwhile: start over with its cycle.
          if (this.cycle !== cycle) {
            this.backgroundAgain = true;
            break;
          }
          // The selected city or a linked one may have loaded while this waited.
          const city = next();
          if (!city) break;
          // Saved prices show when storage answers; the bounded network path runs alongside.
          void this.restore(city);
          try {
            await this.load(city, true);
          } catch {
            if (!this.packets.has(city)) await this.restoreLegacy();
          }
        }
        this.clearLegacy();
      } while (this.backgroundAgain);
    })().finally(() => {
      if (this.backgroundRun === run) this.backgroundRun = undefined;
      this.updateStatus();
    });
    this.backgroundRun = run;
    this.updateStatus();
    return run;
  }

  /** Once every city has its own saved record, drop the whole-world copy. */
  private clearLegacy() {
    const cities = this.coverage?.cities;
    if (
      this.legacyCleared ||
      !this.coverageFromNetwork ||
      !cities?.every((city) => this.persisted.has(city.id))
    )
      return;
    this.legacyCleared = true;
    void this.writer.save([LEGACY_CATALOGUE_KEY, null]).catch(() => {});
  }

  private persist(packet: Packet) {
    // One write per packet: a save in progress or done is not queued again.
    if (packet.save === 'saving' || packet.save === 'saved') return;
    packet.save = 'saving';
    const record: SavedCity = {
      version: 2,
      city: packet.city,
      currencies: SUPPORTED_CURRENCIES,
      etag: packet.etag,
      ...packet.catalogue,
    };
    this.records.set(packet.city, Promise.resolve({ ...record, venues: null }));
    // Writes run in order, so the last outcome per city belongs to its newest packet.
    void this.writer.save([cityCatalogueKey(packet.city), record]).then(
      () => {
        packet.save = 'saved';
        this.persisted.add(packet.city);
        this.saveErrors.delete(packet.city);
        this.reportSaved();
        this.clearLegacy();
      },
      (error: unknown) => {
        packet.save = 'failed';
        this.saveErrors.set(packet.city, error);
        this.reportSaved();
      },
    );
  }

  /** Saving is fine only when no current city is missing its offline copy. */
  private reportSaved() {
    const [error] = this.saveErrors.values();
    this.deps.saved?.(this.saveErrors.size ? (error ?? new Error('Save failed')) : undefined);
  }

  private accept(accepted: Packet | Packet[], network: boolean) {
    const knewCoverage = !!this.coverage;
    for (const packet of Array.isArray(accepted) ? accepted : [accepted]) {
      this.packets.set(packet.city, packet);
      if (network || !this.coverageFromNetwork) {
        this.coverage = packet.catalogue;
        this.coverageFromNetwork ||= network;
      }
    }
    if (this.coverageFromNetwork) {
      const covered = new Set(this.coverage!.cities?.map((city) => city.id));
      let saveErrorRemoved = false;
      for (const city of new Set([...this.packets.keys(), ...this.failures.keys()]))
        if (!covered.has(city)) {
          // Withdrawn coverage: remove its prices here and on this device.
          this.packets.delete(city);
          this.records.delete(city);
          this.restores.delete(city);
          this.persisted.delete(city);
          this.failures.delete(city);
          saveErrorRemoved = this.saveErrors.delete(city) || saveErrorRemoved;
          void this.writer.save([cityCatalogueKey(city), null]).catch(() => {});
        }
      if (saveErrorRemoved) this.reportSaved();
    }
    this.publish();
    // Saved data revealed the cities after a refresh began: visit the rest now.
    if (!knewCoverage && this.cycle > 0) void this.startBackground();
  }

  private publish() {
    const coverage = this.coverage;
    if (!coverage) return;
    const order = coverage.cities?.map((city) => city.id) ?? [];
    const packets = [
      ...order.map((city) => this.packets.get(city)),
      ...[...this.packets.values()].filter((packet) => !order.includes(packet.city)),
    ].filter((packet): packet is Packet => !!packet);
    const priority = this.priority && this.packets.get(this.priority);
    this.snapshot = {
      ...coverage,
      fetchedAt: (priority || packets[0])?.catalogue.fetchedAt ?? coverage.fetchedAt,
      venues: packets.flatMap((packet) => packet.catalogue.venues),
      beerTypes: mergeBeerTypes(packets.map((packet) => packet.catalogue.beerTypes)),
    };
    // Coverage changes before observers see venues from a new city.
    installCatalogueCities(this.snapshot);
    this.updateStatus();
    this.notify();
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  private updateStatus() {
    const covered = this.coverage?.cities?.map((city) => city.id) ?? [];
    const priority = this.priority;
    const next: CatalogueLoadStatus = {
      working:
        this.loads.size > 0 || !!this.backgroundRun || !!this.savedRun || this.restoring.size > 0,
      missing: covered.filter((city) => !this.packets.has(city)),
      failed: [...this.failures.keys()],
      priority,
      prioritySynced: !!priority && this.refreshed.has(priority) && !this.failures.has(priority),
    };
    const previous = this.loadStatus;
    if (
      next.working === previous.working &&
      next.priority === previous.priority &&
      next.prioritySynced === previous.prioritySynced &&
      next.missing.join() === previous.missing.join() &&
      next.failed.join() === previous.failed.join()
    )
      return;
    this.loadStatus = next;
    for (const listener of this.statusListeners) listener();
  }
}

export function catalogueRequest(base: string) {
  return ({ cities, etag, background }: CatalogueRequest, signal: AbortSignal) => {
    const params = new URLSearchParams({
      full: '1',
      cities,
      supportedCurrencies: SUPPORTED_CURRENCIES,
    });
    return fetch(base + '/api/catalogue?' + params, {
      signal,
      headers: etag ? { 'If-None-Match': etag } : undefined,
      // Browsers schedule background cities after the selected city and assets.
      ...(background ? { priority: 'low' } : {}),
    } as RequestInit);
  };
}

/** The app-wide price query: one refresh resolves when the selected city is current. */
export function catalogueOptions(loader: CityCatalogues) {
  return queryOptions({
    queryKey: catalogueQueryKey,
    queryFn: () => loader.refresh(),
    // The loader publishes complete snapshots; never merge them again here.
    structuralSharing: false,
    staleTime: 5 * 60000,
    refetchInterval: 5 * 60000,
    retry: 2,
  });
}

/**
 * Refresh prices through the shared query and wait for every city. Resolves with
 * the catalogue, or `undefined` when the refresh failed: for `city`, when that
 * city failed; otherwise when any city failed. Published data marks the query
 * successful, so failures come from the loader. Usable saved prices stay shown.
 */
export async function refreshCatalogue(
  loader: CityCatalogues,
  refetch: () => Promise<{ isSuccess: boolean }>,
  city?: CityId,
): Promise<Catalogue | undefined> {
  const result = await refetch();
  await loader.settled();
  const { failed } = loader.getStatus();
  if (city ? failed.includes(city) : !result.isSuccess || failed.length > 0) return undefined;
  return loader.catalogue;
}

/** Mirror every loader snapshot (saved, selected city, background cities) into Query. */
export function publishCatalogue(
  client: Pick<QueryClient, 'setQueryData'>,
  loader: CityCatalogues,
) {
  return loader.subscribe(() => {
    client.setQueryData(catalogueQueryKey, loader.catalogue, { updatedAt: loader.syncedAt });
  });
}
