import type { PrivateSyncState } from './private-sync-state';

export type PrivateSyncVersion = { id: string; savedAt: number; data: PrivateSyncState };
type IO = {
  read: <T>(key: string) => Promise<T | null>;
  write: (key: string, value: unknown) => Promise<void>;
};
let sequence = 0;
function unique(used: Set<string>) {
  let id: string;
  do {
    id = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${(sequence++).toString(36)}`;
  } while (used.has(id));
  used.add(id);
  return id;
}

// Callers hold the shared origin lock. Migrate legacy timestamp-only rows before
// exposing them, so identity survives reload and deleting a neighbouring row.
export function privateSyncVersions(key: string, io: IO) {
  async function write(rows: PrivateSyncVersion[]) {
    await io.write(key, rows);
    if (JSON.stringify(await io.read(key)) !== JSON.stringify(rows))
      throw Error('Saved device versions could not be verified. Retry before removing a version.');
  }
  async function read(): Promise<PrivateSyncVersion[]> {
    const raw = (await io.read<Partial<PrivateSyncVersion>[]>(key)) ?? [];
    if (
      !Array.isArray(raw) ||
      raw.some((row) => !row || !Number.isFinite(row.savedAt) || !row.data)
    )
      throw Error('Saved device versions need storage recovery.');
    const used = new Set<string>(
      raw.flatMap((row) => (typeof row.id === 'string' && row.id.length > 0 ? [row.id] : [])),
    );
    const seen = new Set<string>();
    let changed = false;
    const rows = raw.map((row) => {
      const valid = typeof row.id === 'string' && row.id.length > 0 && !seen.has(row.id);
      const id = valid ? row.id! : unique(used);
      seen.add(id);
      if (!valid) changed = true;
      return { ...row, id } as PrivateSyncVersion;
    });
    if (changed) await write(rows);
    return rows;
  }
  return {
    read,
    async preserve(data: PrivateSyncState) {
      const rows = await read();
      if (rows.some((row) => JSON.stringify(row.data) === JSON.stringify(data))) return;
      if (rows.length >= 10)
        throw Error('Ten preserved device versions need review before replacing another one.');
      await write([
        ...rows,
        { id: unique(new Set(rows.map((row) => row.id))), savedAt: Date.now(), data },
      ]);
    },
    async remove(id: string) {
      const rows = await read();
      await write(rows.filter((row) => row.id !== id));
    },
  };
}
