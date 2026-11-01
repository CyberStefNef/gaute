import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
export type PrivacyCheckpoint = {
  version: 1;
  sourceInstance: string;
  generatedAt: number;
  retainedFrom: number;
  records: Record<string, unknown>[];
  fenceId?: string;
  security?: { table: string; component?: string; rows: Record<string, unknown>[] }[];
};
type Ring = { active: string; keys: Record<string, string> };
type Envelope = {
  version: 1;
  sourceInstance: string;
  keyId: string;
  nonce: string;
  body: string;
  tag: string;
};
const aad = (sourceInstance: string, keyId: string) =>
  Buffer.from(
    JSON.stringify({
      format: 'Gaute administrative privacy checkpoint',
      version: 1,
      sourceInstance,
      keyId,
    }),
  );
function key(ring: Ring, id: string) {
  const raw = ring.keys[id];
  if (!raw || Buffer.from(raw, 'base64').length !== 32)
    throw Error('The separate privacy checkpoint key is unavailable.');
  return Buffer.from(raw, 'base64');
}
export function sealPrivacyCheckpoint(value: PrivacyCheckpoint, ring: Ring): Envelope {
  if (
    !value.sourceInstance ||
    value.sourceInstance.length > 200 ||
    value.version !== 1 ||
    !Number.isSafeInteger(value.generatedAt) ||
    !Number.isSafeInteger(value.retainedFrom) ||
    !Array.isArray(value.records)
  )
    throw Error('Invalid administrative checkpoint.');
  const nonce = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key(ring, ring.active), nonce);
  cipher.setAAD(aad(value.sourceInstance, ring.active));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return {
    version: 1,
    sourceInstance: value.sourceInstance,
    keyId: ring.active,
    nonce: nonce.toString('base64'),
    body: body.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}
export function openPrivacyCheckpoint(
  input: unknown,
  ring: Ring,
  conditions: {
    sourceInstance: string;
    maintenanceStartedAt: number;
    backupCreatedAt: number;
    now?: number;
  },
): PrivacyCheckpoint {
  try {
    const envelope = input as Envelope;
    if (envelope.version !== 1 || envelope.sourceInstance !== conditions.sourceInstance)
      throw Error();
    const nonce = Buffer.from(envelope.nonce, 'base64'),
      tag = Buffer.from(envelope.tag, 'base64');
    if (nonce.length !== 12 || tag.length !== 16) throw Error();
    const decipher = createDecipheriv('aes-256-gcm', key(ring, envelope.keyId), nonce);
    decipher.setAAD(aad(envelope.sourceInstance, envelope.keyId));
    decipher.setAuthTag(tag);
    const value = JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(envelope.body, 'base64')),
        decipher.final(),
      ]).toString('utf8'),
    ) as PrivacyCheckpoint;
    const now = conditions.now ?? Date.now();
    if (
      ![conditions.maintenanceStartedAt, conditions.backupCreatedAt, now, value.retainedFrom].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      )
    )
      throw Error();
    if (
      value.version !== 1 ||
      value.sourceInstance !== conditions.sourceInstance ||
      !Array.isArray(value.records) ||
      value.records.length > 1_000_000 ||
      !Number.isSafeInteger(value.generatedAt) ||
      !Number.isSafeInteger(value.retainedFrom) ||
      value.generatedAt < conditions.maintenanceStartedAt ||
      value.generatedAt > now + 120000 ||
      conditions.maintenanceStartedAt > now + 120000 ||
      conditions.backupCreatedAt > conditions.maintenanceStartedAt ||
      value.retainedFrom > conditions.backupCreatedAt ||
      conditions.maintenanceStartedAt - conditions.backupCreatedAt > 14 * 86400000
    )
      throw Error();
    return value;
  } catch {
    throw Error(
      'Restore admission denied: checkpoint authentication, instance, coverage, backup age or maintenance fence could not be verified.',
    );
  }
}
