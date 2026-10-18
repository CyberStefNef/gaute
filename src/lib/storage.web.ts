// Large catalogues exceed localStorage's quota. Keep that disposable cache in
// IndexedDB; personal plans and group identities retain their existing keys.
let opened: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  if (!opened)
    opened = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gaute-catalogue', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('cache');
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Catalogue storage is blocked'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opened = undefined;
        };
        resolve(db);
      };
    }).catch((error) => {
      opened = undefined;
      throw error;
    });
  return opened;
}

async function readCatalogue<T>(): Promise<T | null> {
  const db = await database();
  return new Promise<T | null>((resolve, reject) => {
    const transaction = db.transaction('cache', 'readonly');
    const request = transaction.objectStore('cache').get('catalogue');
    transaction.oncomplete = () => resolve((request.result as T | undefined) ?? null);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('Catalogue read aborted'));
  });
}

export async function readState<T>(key: string): Promise<T | null> {
  if (key === 'catalogue' && typeof indexedDB !== 'undefined') {
    try {
      const cached = await readCatalogue<T>();
      if (cached !== null) return cached;
    } catch {
      /* An older localStorage cache may still be readable. */
    }
  }
  const saved = localStorage.getItem('pils:' + key);
  return saved ? JSON.parse(saved) : null;
}

export async function writeState(key: string, value: unknown): Promise<void> {
  if (key !== 'catalogue' || typeof indexedDB === 'undefined') {
    localStorage.setItem('pils:' + key, JSON.stringify(value));
    return;
  }
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('cache', 'readwrite');
    transaction.objectStore('cache').put(value, 'catalogue');
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('Catalogue write aborted'));
  });
  // Only remove the legacy price cache after a successful durable write.
  try {
    localStorage.removeItem('pils:catalogue');
  } catch {
    /* Cache cleanup is optional. */
  }
}
