// Everything is kept in this browser only: people (face templates, no photos) in
// IndexedDB, results and settings in localStorage. Each call survives the store
// being blocked (private window): the page then works for this visit only.

const DB = "face-lab", PEOPLE = "people";
let memory = null; // used when IndexedDB is blocked

function open() {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(PEOPLE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PEOPLE, mode);
    const result = fn(tx.objectStore(PEOPLE));
    tx.oncomplete = () => resolve(result.result);
    tx.onerror = () => reject(tx.error);
  });
}

export const storageWorks = () => memory === null;

export async function loadPeople() {
  try { return await run("readonly", (s) => s.getAll()); }
  catch { memory = memory || []; return memory; }
}

export async function savePerson(person) {
  if (memory) { memory = memory.filter((p) => p.id !== person.id).concat(person); return; }
  try { await run("readwrite", (s) => s.put(person)); }
  catch { memory = (await loadPeople()).filter((p) => p.id !== person.id).concat(person); }
}

export async function removePerson(id) {
  if (memory) { memory = memory.filter((p) => p.id !== id); return; }
  try { await run("readwrite", (s) => s.delete(id)); } catch { /* nothing to remove */ }
}

export function readJson(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
export function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* blocked: keep going */ }
}
