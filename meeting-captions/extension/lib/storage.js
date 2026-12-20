// Where settings and transcripts are kept: the extension's storage, or on the
// website the browser's own database. Both stay on this computer.
function browserStorage() {
  let opened;
  const run = async (mode, work) => {
    opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("meeting-captions", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("values");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = (await opened).transaction("values", mode);
    const result = work(transaction.objectStore("values"));
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
    return result;
  };
  return {
    async get(keys) {
      const list = [keys].flat();
      const requests = await run("readonly", (store) => list.map((key) => store.get(key)));
      return Object.fromEntries(list.map((key, i) => [key, requests[i].result]).filter(([, value]) => value !== undefined));
    },
    async set(values) {
      await run("readwrite", (store) => Object.entries(values).forEach(([key, value]) => store.put(value, key)));
    },
    async remove(keys) {
      await run("readwrite", (store) => [keys].flat().forEach((key) => store.delete(key)));
    },
  };
}

export const local = globalThis.chrome?.storage?.local ?? (globalThis.indexedDB ? browserStorage() : null);
