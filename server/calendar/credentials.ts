import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

type Keys = { active: string; keys: Record<string, string> };
function configuration(): Keys {
  try {
    const config = JSON.parse(process.env.GAUTE_CALENDAR_TOKEN_KEYS || '') as Keys;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(config.active) || !config.keys[config.active]) throw Error();
    return config;
  } catch {
    throw new Error('Calendar credential protection is not configured.');
  }
}
function key(config: Keys, id: string) {
  const value = Buffer.from(config.keys[id] || '', 'base64');
  if (value.length !== 32) throw new Error('Calendar credential key is unavailable.');
  return value;
}
export function sealCalendarCredential(secret: string, binding: string) {
  if (!secret || secret.length > 16_384) throw new Error('Invalid calendar credential.');
  const config = configuration(),
    iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(config, config.active), iv);
  cipher.setAAD(Buffer.from(binding));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [
    config.active,
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}
export function openCalendarCredential(sealed: string, binding: string) {
  try {
    const [id, nonce, tag, encrypted, extra] = sealed.split('.');
    if (extra !== undefined || !id || !nonce || !tag || !encrypted) throw Error();
    const iv = Buffer.from(nonce, 'base64url'),
      authTag = Buffer.from(tag, 'base64url');
    if (iv.length !== 12 || authTag.length !== 16) throw Error();
    const decipher = createDecipheriv('aes-256-gcm', key(configuration(), id), iv);
    decipher.setAAD(Buffer.from(binding));
    decipher.setAuthTag(authTag);
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new Error('Calendar credential cannot be opened.');
  }
}
