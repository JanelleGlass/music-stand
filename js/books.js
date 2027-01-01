// Practice books: PDFs that keep themselves up to date. They come from one
// fixed address, a small public site with a list (books.json) and the PDFs:
//
//   { "books": [{ "id": "my-scale-book", "name": "My Scale Book",
//       "file": "my-scale-book.pdf", "sha256": "<of the PDF>",
//       "pages": 36, "updated": "2027-01-03" }] }
//
// Here are the rules and one check of the site, which talks to the site and
// to this device's library only through adapters (bookSite below and
// js/books-local.js; fakes in the tests). No DOM or IndexedDB here, unit
// tested (tests/books.test.mjs).
//
// A book's score has the book's id in its field book. Each device also keeps
// a record of every book it has or had:
//   { id, name, updated, storedAt, pages, listed, deleted, scoreIds, hashes,
//     driveIds }
// listed: still in books.json. deleted: deleted on this device, so it isn't
// added again. scoreIds, hashes and driveIds: the score, PDF and Google Drive
// file it was before it became a practice book, so that Google Drive sync
// knows its old copy and its old markings (js/sync-plan.js, js/sync-data.js).
//
// New pages are only ever added at the end of a book, so markings, which go
// by page number, stay right.
import { sameName } from './links.js';

// The only place practice books are loaded from.
export const BOOKS_URL = 'https://janelleglass.github.io/practice-books/';

const CHECK_GAP_MS = 15 * 60 * 1000;
const LIST_TIMEOUT_MS = 12 * 1000;
const PDF_TIMEOUT_MS = 3 * 60 * 1000;

const text = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 200) : '');

// The books in a parsed books.json; null if it isn't one. An entry that
// isn't complete is left out. A file is only ever a plain name next to
// books.json, never an address or a path.
export function parseBooks(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.books)) return null;
  const out = [];
  for (const b of raw.books) {
    if (!b || typeof b !== 'object') continue;
    const name = text(b.name);
    const sha256 = typeof b.sha256 === 'string' ? b.sha256.toLowerCase() : '';
    if (typeof b.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(b.id)) continue;
    if (!name || !sameName(name, name)) continue;
    if (typeof b.file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.pdf$/.test(b.file)) continue;
    if (!/^[0-9a-f]{64}$/.test(sha256)) continue;
    if (out.some((x) => x.id === b.id || sameName(x.name, name))) continue;
    const updated = typeof b.updated === 'string' && /^\d{4}-\d\d-\d\d$/.test(b.updated) ? b.updated : '';
    out.push({ id: b.id, name, file: b.file, sha256, pages: Math.max(0, Math.round(Number(b.pages)) || 0), updated });
  }
  return out;
}

// The site, never through a cache.
export function bookSite(fetchFn = (...args) => fetch(...args)) {
  async function get(path, ms, read) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    try {
      const res = await fetchFn(BOOKS_URL + path, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: stop.signal });
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return await read(res);
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    list: () => get('books.json', LIST_TIMEOUT_MS, (r) => r.json()),
    // The ?v= keeps the website's own servers from handing out the PDF as it
    // was before the update.
    pdf: (entry) => get(`${entry.file}?v=${entry.sha256}`, PDF_TIMEOUT_MS, (r) => r.arrayBuffer()),
  };
}

export function blankRecord(id, name = '') {
  return { id, name, updated: '', storedAt: 0, pages: 0, listed: true, deleted: false, scoreIds: [], hashes: [], driveIds: [] };
}

const withOne = (list, x) => (x && !(list || []).includes(x) ? [...(list || []), x] : list || []);

// The record once a score that was here becomes the book. link: the Google
// Drive file it was synced with, if any.
export function takenOver(rec, entry, file, link) {
  const r = { ...blankRecord(entry.id), ...(rec || {}) };
  return {
    ...r,
    name: entry.name,
    deleted: false,
    listed: true,
    scoreIds: withOne(r.scoreIds, file.id),
    hashes: withOne(r.hashes, file.hash),
    driveIds: withOne(r.driveIds, link && link.driveId),
  };
}

// The records, with one made up for a book whose score is here without any
// (from a backup of another device).
export function allRecords(records, files) {
  const out = new Map(records.map((r) => [r.id, r]));
  for (const f of files) {
    if (f.book && !out.has(f.book)) out.set(f.book, { ...blankRecord(f.book, f.name), scoreIds: [f.id], hashes: f.hash ? [f.hash] : [] });
  }
  return [...out.values()];
}

// The score here that a new book takes over: one with its name that isn't a
// practice book yet. With several, the one with the same PDF, or else the
// one opened last.
export function scoreToTakeOver(files, entry) {
  const same = files.filter((f) => !f.book && sameName(f.name, entry.name));
  return same.find((f) => f.hash === entry.sha256) ||
    same.sort((a, b) => (b.openedAt || b.addedAt || 0) - (a.openedAt || a.addedAt || 0))[0] || null;
}

async function sha256Hex(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}

// options:
//   site, local        the adapters
//   online()           the device has a connection, as far as it knows
//   isOpen(scoreId)    the score is open (or opening): it can't be swapped
//   canStore()         false while nothing may be stored (a backup import)
//   aroundStore(fn)    runs fn, which changes the library, with sync paused
//   now()              the time, in ms
export function initBooks({ site, local, online = () => true, isOpen = () => false, canStore = () => true, aroundStore = (fn) => fn(), now = () => Date.now() }) {
  const listeners = new Set();
  let running = null;
  let waiting = new Set(); // book ids whose new version waits for the score to close
  const emit = () => { for (const fn of listeners) fn(); };

  // Brings one book up to date. Resolves to what happened: 'same', 'stored',
  // 'waiting' or 'deleted'.
  async function bring(entry) {
    const rec = (await local.books()).find((r) => r.id === entry.id) || null;
    let files = await local.scores();
    let score = files.find((f) => f.book === entry.id) || null;
    if (!score && rec && rec.deleted) {
      await local.remember(entry.id, { name: entry.name, listed: true });
      return 'deleted';
    }
    const old = score ? null : scoreToTakeOver(files, entry);
    if (old) {
      if (!(await aroundStore(() => local.takeOver(old.id, entry, canStore)))) return 'waiting';
      files = await local.scores();
      score = files.find((f) => f.book === entry.id) || null;
    }
    const current = { name: entry.name, listed: true, deleted: false, updated: entry.updated, pages: entry.pages };
    if (score && score.hash === entry.sha256 && !score.damaged) {
      await local.remember(entry.id, current);
      return 'same';
    }
    if (score && isOpen(score.id)) return 'waiting';

    const buf = await site.pdf(entry);
    if ((await sha256Hex(buf)) !== entry.sha256) throw new Error(`${entry.file} isn’t the PDF books.json describes`);
    const allow = () => canStore() && !(score && isOpen(score.id));
    const r = await aroundStore(() => local.store(entry, buf, score && score.id, allow));
    if (r.status === 'busy') return 'waiting';
    if (r.status === 'gone') return 'deleted'; // deleted here while it downloaded
    // The same PDF is here under another name: that score is the book.
    if (r.status === 'same' && !(await aroundStore(() => local.takeOver(r.id, entry, canStore)))) return 'waiting';
    await local.remember(entry.id, { ...current, storedAt: now() });
    return 'stored';
  }

  async function pass(force) {
    const state = await local.state();
    const since = now() - (state.checkedAt || 0);
    if (!force && since >= 0 && since < CHECK_GAP_MS && !(await local.scores()).some((f) => f.book && f.damaged)) return { skipped: true };
    if (!online()) return { offline: true };
    await local.setState({ checkedAt: now() });
    let list;
    try {
      list = parseBooks(await site.list());
      if (!list) throw new Error('books.json isn’t a list of books');
    } catch (e) {
      return { offline: true, error: e };
    }
    await local.setState({ names: list.map((b) => b.name), readAt: now() });
    const out = { stored: [], waiting: [], failed: [] };
    for (const entry of list) {
      try {
        const what = await bring(entry);
        if (out[what]) out[what].push(entry.id);
      } catch (e) {
        console.warn('Practice book not updated', entry.id, e);
        out.failed.push(entry.id);
      }
    }
    for (const r of await local.books()) {
      if (r.listed && !list.some((b) => b.id === r.id)) await local.remember(r.id, { listed: false });
    }
    waiting = new Set(out.waiting);
    return out;
  }

  // Never rejects: a check that fails changes nothing.
  function start(force) {
    const before = running || Promise.resolve();
    const p = before.then(() => pass(force)).catch((e) => {
      console.warn('Practice books check failed', e);
      return { offline: true, error: e };
    }).then((r) => {
      if (running === p) running = null;
      emit();
      return r;
    });
    running = p;
    emit();
    return p;
  }

  const api = {
    // Checks the site, at most once every 15 minutes unless forced. Resolves
    // to { stored, waiting, failed } (book ids), { skipped } or { offline }.
    check({ force = false } = {}) {
      if (!force && running) return running;
      return start(force);
    },

    // A score closed: a new version that waited for it can go in now.
    closed() {
      if (!waiting.size) return Promise.resolve(null);
      waiting = new Set();
      return start(true);
    },

    // A book's PDF here turned out to be damaged, while it's open.
    damaged(bookId) { waiting.add(bookId); },

    // Puts a book deleted here back.
    async addBack(id) {
      await local.remember(id, { deleted: false });
      return start(true);
    },

    // What a link's name means: { score, record } of the book with that name
    // (whatever its score is called here), or null.
    async named(name) {
      const record = (await local.books()).find((r) => sameName(r.name, name));
      if (!record) return null;
      return { record, score: (await local.scores()).find((f) => f.book === record.id) || null };
    },

    // Whether the site should be asked before a link opens: files holds the
    // library, link is { score, page? }, and guess says another score here
    // would do (its name holds the link's words). The books on the site are
    // known from the last check; if there never was one, they might have it.
    async mayHelp(link, files, guess = false) {
      const book = await api.named(link.score);
      const here = (book && book.score) || files.find((f) => sameName(f.name, link.score)) || null;
      if (!here && book && book.record.deleted) return false;
      if (here && !(link.page > here.pageCount)) return false;
      if (here && here.book) return true;
      if (!here && !guess) return true;
      const { names } = await local.state();
      return !names || names.some((n) => sameName(n, link.score));
    },

    get checking() { return !!running; },
    isWaiting: (id) => waiting.has(id),
    state: () => local.state(),
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return api;
}
