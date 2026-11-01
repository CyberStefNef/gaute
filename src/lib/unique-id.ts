const random = () => Math.random().toString(36).slice(2);

/** Client-generated identity for retries and records; never a credential. */
export const uniqueId = (prefix = '') =>
  `${prefix}${Date.now().toString(36)}_${random()}_${random()}`;
