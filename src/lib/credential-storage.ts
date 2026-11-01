// Only credentials use the OS vault. Queue snapshots and offline operations stay
// in SQLite, so large plans never hit SecureStore's per-value size limits.
type RecordValue = Record<string, unknown>;
type VaultRow = { ref: string; publicValue: RecordValue };
type Envelope = { __gauteCredentials: 1; kind: 'session' | 'groups'; rows: VaultRow[] };
export type CredentialStorageDependencies = {
  readRaw: (key: string) => Promise<unknown>;
  writeRaw: (key: string, value: unknown) => Promise<void>;
  readSecret: (key: string) => Promise<string | null>;
  writeSecret: (key: string, value: string) => Promise<void>;
  deleteSecret: (key: string) => Promise<void>;
  unique: () => string;
};
const credentialFields = [
  'token',
  'memberToken',
  'adminToken',
  'viewToken',
  'pushToken',
  'pushTokens',
];
const object = (value: unknown): value is RecordValue =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const envelope = (value: unknown): value is Envelope =>
  object(value) && value.__gauteCredentials === 1 && Array.isArray(value.rows);
export const GROUP_ACCESS_RECOVERY = 'unavailableGroupState';
export const isCredentialState = (key: string) =>
  key === 'convexSession' ||
  key === 'convexGroupIdentities' ||
  key.startsWith('identitySession:') ||
  key.startsWith('identityGroups:');
const sessionState = (key: string) => key === 'convexSession' || key.startsWith('identitySession:');

export function createCredentialStorage(deps: CredentialStorageDependencies) {
  const knownSecrets = new Map<string, string>();
  const pending = new Map<string, Promise<unknown>>();
  function serial<T>(key: string, action: () => Promise<T>): Promise<T> {
    const task = (pending.get(key) || Promise.resolve()).catch(() => {}).then(action);
    pending.set(key, task);
    return task;
  }
  // A restore can bring SQLite back without its Keychain items. Keep the entire
  // public snapshot/outbox before allowing a new membership to replace it. Never
  // replay another identity's pending operations under the new membership.
  function preserveUnavailable(key: string, row: VaultRow) {
    knownSecrets.delete(row.ref);
    return serial(GROUP_ACCESS_RECOVERY, async () => {
      const previous = await deps.readRaw(GROUP_ACCESS_RECOVERY);
      const rows = Array.isArray(previous) ? previous : [];
      if (!rows.some((saved) => object(saved) && saved.ref === row.ref))
        await deps.writeRaw(GROUP_ACCESS_RECOVERY, [...rows, { key, ...row }]);
    });
  }
  async function save(key: string, value: unknown, previous: unknown) {
    const created: string[] = [];
    let next: unknown = value;
    try {
      if (object(value)) {
        const rows: VaultRow[] = [];
        const entries = sessionState(key) ? [['', value] as const] : Object.entries(value);
        for (const [identityKey, entry] of entries) {
          if (!object(entry)) throw new Error('Invalid saved group identity.');
          const publicValue = { ...entry },
            secrets: RecordValue = {};
          for (const field of credentialFields) {
            if (field in publicValue) {
              secrets[field] = publicValue[field];
              delete publicValue[field];
            }
          }
          // Remembered-group keys contain the invite token too.
          if (!sessionState(key)) secrets.identityKey = identityKey;
          const encoded = JSON.stringify(secrets);
          const previousRow = envelope(previous) ? previous.rows[rows.length] : undefined;
          const oldSecret = previousRow
            ? (knownSecrets.get(previousRow.ref) ?? (await deps.readSecret(previousRow.ref)))
            : null;
          let ref: string;
          if (previousRow && oldSecret === encoded) ref = previousRow.ref;
          else {
            ref = 'gaute.credentials.' + deps.unique();
            created.push(ref);
            await deps.writeSecret(ref, encoded);
          }
          knownSecrets.set(ref, encoded);
          rows.push({ ref, publicValue });
        }
        next = {
          __gauteCredentials: 1,
          kind: sessionState(key) ? 'session' : 'groups',
          rows,
        } satisfies Envelope;
      }
      // Commit the SQLite reference only after every vault write succeeds.
      await deps.writeRaw(key, next);
    } catch (error) {
      await Promise.all(
        created.map((ref) => {
          knownSecrets.delete(ref);
          return deps.deleteSecret(ref).catch(() => {});
        }),
      );
      throw error;
    }
    // Cleanup is best-effort: failure must not turn a committed save into an error.
    if (envelope(previous)) {
      const retained = new Set(envelope(next) ? next.rows.map((row) => row.ref) : []);
      await Promise.all(
        previous.rows
          .filter((row) => !retained.has(row.ref))
          .map((row) => {
            knownSecrets.delete(row.ref);
            return deps.deleteSecret(row.ref).catch(() => {});
          }),
      );
    }
  }
  return {
    read: <T>(key: string): Promise<T | null> =>
      serial(key, async () => {
        const value = await deps.readRaw(key);
        if (value == null) return null;
        if (!envelope(value)) throw new Error('Invalid saved group credentials.');
        const restored: RecordValue = {};
        for (const row of value.rows) {
          const saved = await deps.readSecret(row.ref);
          if (saved === null) {
            await preserveUnavailable(key, row);
            if (value.kind === 'session') return null;
            continue;
          }
          knownSecrets.set(row.ref, saved);
          const secrets = JSON.parse(saved) as RecordValue;
          if (value.kind === 'session') return { ...row.publicValue, ...secrets } as T;
          const { identityKey, ...credentials } = secrets;
          if (typeof identityKey !== 'string') throw new Error('Invalid saved group identity.');
          Object.defineProperty(restored, identityKey, {
            value: { ...row.publicValue, ...credentials },
            enumerable: true,
          });
        }
        return restored as T;
      }),
    write: (key: string, value: unknown) =>
      serial(key, async () => save(key, value, await deps.readRaw(key))),
  };
}
