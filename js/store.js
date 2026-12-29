// Songs added from this computer are kept in IndexedDB.
let opened;
function db() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('autotune', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('songs', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opened;
}

async function tx(mode, operation) {
  const transaction = (await db()).transaction('songs', mode);
  const request = operation(transaction.objectStore('songs'));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export const localSongs = {
  all: () => tx('readonly', s => s.getAll()),
  put: song => tx('readwrite', s => s.put(song)),
  remove: id => tx('readwrite', s => s.delete(id)),
};
