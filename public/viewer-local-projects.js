// Local roots share one browser-local file set across navigation and reload.
// History entries contain only its key and the chosen project-relative path.
const recent = new Map();
const maxIdle = 24 * 60 * 60 * 1000;

async function projectStore(id,operation) {
  const db = await new Promise((resolve,reject)=>{
    const request = indexedDB.open('usd-viewer-local-projects',1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects').createIndex('used','used');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx = db.transaction('projects','readwrite');
      const store = tx.objectStore('projects');
      const expired = store.index('used').openKeyCursor(IDBKeyRange.upperBound(Date.now()-maxIdle));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (!cursor) return;
        if (cursor.primaryKey !== id) store.delete(cursor.primaryKey);
        cursor.continue();
      };
      const request = operation(store);
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function saveLocalProject(files) {
  const id = crypto.randomUUID();
  try { await projectStore(id,store=>store.put({files,used:Date.now()},id)); }
  catch (error) {
    // Browsing still works in this document when the browser denies storage.
    recent.set(id,files);
    console.warn('Local files are available for this page session only.',error);
  }
  return id;
}

export async function loadLocalProject(id) {
  if (recent.has(id)) return recent.get(id);
  const project = await projectStore(id,store=>{
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) store.put({...request.result,used:Date.now()},id);
    };
    return request;
  });
  if (!project) throw new Error('Local files are unavailable. Open the folder again.');
  return project.files;
}
