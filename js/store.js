// What stays on this computer, in IndexedDB: songs that were added, and the latest take of every song.
const opened = {};
function db(name, store) {
  opened[name] ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'id' });
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close(); // so that all data can be cleared
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  return opened[name];
}

/** One store per database, so that a new one never has to wait for older open tabs. */
export function storeIn(name, store) {
  async function tx(mode, operation) {
    const transaction = (await db(name, store)).transaction(store, mode);
    const request = operation(transaction.objectStore(store));
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }
  return {
    all: () => tx('readonly', s => s.getAll()),
    get: id => tx('readonly', s => s.get(id)),
    put: item => tx('readwrite', s => s.put(item)),
    remove: id => tx('readwrite', s => s.delete(id)),
  };
}

export const localSongs = storeIn('autotune', 'songs');
export const takes = storeIn('autotune-takes', 'takes');
