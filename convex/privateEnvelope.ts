// Separate key ring from authentication and calendar grants. Only server-side
// code opens these envelopes; exports never include ciphertext or vault keys.
type KeyRing = { active: string; keys: Record<string, string> };
const encode = (bytes: Uint8Array) => {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(text);
};
const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
function config(): KeyRing {
  try {
    const value = JSON.parse(process.env.GAUTE_PRIVATE_DATA_KEYS || '') as KeyRing;
    if (
      !/^[A-Za-z0-9_-]{1,64}$/.test(value.active) ||
      decode(value.keys[value.active]).length !== 32
    )
      throw Error();
    return value;
  } catch {
    throw Error('Private synchronization encryption is not configured.');
  }
}
export function privateVaultConfigured() {
  try {
    config();
    return true;
  } catch {
    return false;
  }
}
async function key(ring: KeyRing, id: string) {
  const raw = decode(ring.keys[id] || '');
  if (raw.length !== 32) throw Error('Private synchronization key unavailable.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function sealPrivate(value: unknown, binding: string) {
  const text = JSON.stringify(value);
  if (new TextEncoder().encode(text).length > 500_000) throw Error('Private record is too large.');
  const ring = config(),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(binding) },
    await key(ring, ring.active),
    new TextEncoder().encode(text),
  );
  return [ring.active, encode(iv), encode(new Uint8Array(sealed))].join('.');
}
export async function openPrivate<T>(envelope: string, binding: string): Promise<T> {
  try {
    const [id, nonce, data, extra] = envelope.split('.');
    if (!id || !nonce || !data || extra || decode(nonce).length !== 12) throw Error();
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(nonce), additionalData: new TextEncoder().encode(binding) },
      await key(config(), id),
      decode(data),
    );
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    throw Error('Private synchronization record could not be opened.');
  }
}
