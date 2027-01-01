// This device's side of practice books (js/books.js): their scores and
// records in IndexedDB. tests/fake-device.mjs is the test version.
//
// In the kv store:
//   book:<id>    the record of a book (js/books.js)
//   books:state  { checkedAt, readAt, names }: the last check, the last one
//                that could read the list, and the names in it
import * as db from './db.js';
import { listFiles, storePdf, newId, libraryEdited, notifyLibraryChange } from './data.js';
import { allRecords, blankRecord, takenOver } from './books.js';
import { sameContent } from './notes-merge.js';

export async function bookRecords(files = null) {
  const kept = (await db.getAllWithPrefix('kv', 'book:')).map(([, r]) => r);
  return allRecords(kept, files || (await listFiles()));
}

export const booksLocal = {
  books: () => bookRecords(),
  scores: () => listFiles(),
  state: async () => (await db.get('kv', 'books:state')) || {},
  setState: (patch) => db.update('kv', 'books:state', (s) => ({ ...(s || {}), ...patch })),

  async remember(id, patch) {
    const made = (await bookRecords()).find((r) => r.id === id);
    const wrote = await db.update('kv', `book:${id}`, (r) => {
      const next = { ...blankRecord(id), ...(r || made || {}), ...patch };
      return r && sameContent(next, r) ? undefined : next;
    });
    if (wrote) notifyLibraryChange();
  },

  // Makes a score that is here the book: its PDF is no longer synced with
  // Google Drive, whose copy stays as it is. In one transaction. Resolves to
  // whether it did.
  async takeOver(scoreId, entry, allow) {
    let did = false;
    await db.transact(['files', 'kv'], (s) => {
      const file = s.files.get(scoreId);
      const link = s.kv.get(`sync:link:${scoreId}`);
      const rec = s.kv.get(`book:${entry.id}`);
      rec.onsuccess = () => {
        const f = file.result;
        if (!f || (f.book && f.book !== entry.id) || !allow()) return;
        did = true;
        s.files.put({ ...f, book: entry.id });
        s.kv.put(takenOver(rec.result, entry, f, link.result), `book:${entry.id}`);
        s.kv.delete(`sync:link:${scoreId}`);
      };
    });
    if (did) libraryEdited();
    return did;
  },

  // Stores a book's PDF: into the score scoreId, or as a new score. Resolves
  // to { status: 'stored' | 'busy' | 'gone' | 'same', id }.
  async store(entry, buf, scoreId, allow) {
    const fields = scoreId
      ? { id: scoreId, hash: entry.sha256 }
      : { id: newId(), name: entry.name, hash: entry.sha256, addedAt: Date.now(), book: entry.id };
    const { meta, existing, refused } = await storePdf(buf, fields, { replace: !!scoreId, allow });
    if (refused) return { status: 'busy' };
    if (!meta) return existing ? { status: 'same', id: existing } : { status: 'gone' };
    // A new book may have markings waiting in Google Drive.
    if (scoreId) notifyLibraryChange();
    else libraryEdited();
    return { status: 'stored', id: meta.id };
  },
};
