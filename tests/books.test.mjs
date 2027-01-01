// Run with: node --test tests/*.test.mjs
// Practice books that keep themselves up to date: fake devices, a fake books
// site and one fake Google Drive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initBooks, bookSite, parseBooks, BOOKS_URL } from '../js/books.js';
import { syncOnce } from '../js/sync-engine.js';
import { dataPending } from '../js/sync-data.js';
import { planFiles } from '../js/merge.js';
import { FakeDrive } from './fake-drive.mjs';
import { FakeDevice } from './fake-device.mjs';
import { sha256Hex } from './sha256.mjs';

const MIN = 60_000;
const NAME = 'My Scale Book';
// A made-up PDF, as the fake device reads them: a line for each page.
const pdf = (pages, label = 'scale') => `%PDF${Array.from({ length: pages }, (_, i) => `\n${label} ${i + 1}`).join('')}`;
const bytes = (s) => new TextEncoder().encode(s);

// The books site.
class FakeSite {
  constructor() {
    this.entries = new Map();
    this.pdfs = new Map();
    this.lists = 0;
    this.downloads = 0;
    this.down = false;
  }

  put(id, name, content, patch = {}) {
    this.pdfs.set(`${id}.pdf`, bytes(content));
    this.entries.set(id, { id, name, file: `${id}.pdf`, sha256: sha256Hex(bytes(content)), pages: content.split('\n').length - 1, updated: '2027-01-03', ...patch });
  }

  async list() {
    this.lists++;
    if (this.down) throw new TypeError('offline');
    return { books: [...this.entries.values()] };
  }

  async pdf(entry) {
    this.downloads++;
    if (this.down) throw new TypeError('offline');
    return this.pdfs.get(entry.file).slice().buffer;
  }
}

function setup(...names) {
  const drive = new FakeDrive();
  const site = new FakeSite();
  const clock = { now: 1_700_000_000_000 };
  const devices = names.map((n) => {
    const d = new FakeDevice(n, clock);
    d.open = null;
    d.online = true;
    d.practice = initBooks({ site, local: d.bookStore, isOpen: (id) => d.open === id, online: () => d.online, now: () => clock.now });
    d.update = () => d.practice.check({ force: true });
    d.content = (id) => new TextDecoder().decode(d.blobs.get(id));
    return d;
  });
  return { drive, site, clock, devices };
}

const sync = (drive, device) => syncOnce({ remote: drive, local: device, now: () => device.now() });
const pdfsIn = (drive) => [...drive.files.values()].map((f) => f.meta).filter((m) => m.appProperties.msKind === 'score');

const quiet = async (fn) => {
  const warn = console.warn;
  console.warn = () => {};
  try { return await fn(); } finally { console.warn = warn; }
};

// ---- books.json and the site ----

test('only complete entries with a plain file name count', () => {
  const ok = { id: 'my-scale-book', name: NAME, file: 'my-scale-book.pdf', sha256: 'a'.repeat(64), pages: 36, updated: '2027-01-03' };
  assert.deepEqual(parseBooks({ books: [ok] }), [ok]);
  assert.deepEqual(parseBooks({ books: [] }), []);
  for (const bad of [null, [], {}, { books: 'x' }, 'books']) assert.equal(parseBooks(bad), null);
  for (const patch of [
    { file: 'https://elsewhere.test/x.pdf' }, { file: '//elsewhere.test/x.pdf' }, { file: '../music-stand/x.pdf' },
    { file: 'a/b.pdf' }, { file: 'a%2fb.pdf' }, { file: 'x.html' }, { file: 'x.pdf?y=.pdf' }, { file: '' },
    { sha256: 'abc' }, { sha256: undefined }, { id: 'a:b' }, { id: '' }, { name: '' }, { name: '…' },
  ]) assert.deepEqual(parseBooks({ books: [{ ...ok, ...patch }, null] }), [], JSON.stringify(patch));
  // The same id or name twice: the first counts.
  assert.equal(parseBooks({ books: [ok, { ...ok, id: 'other' }, { ...ok, name: 'Other' }] }).length, 1);
});

test('the site is one fixed address, asked past every cache', async () => {
  const calls = [];
  const site = bookSite(async (url, opts) => {
    calls.push({ url, opts });
    return new Response(url.includes('.json') ? '{"books":[]}' : 'pdf');
  });
  await site.list();
  await site.pdf({ file: 'my-scale-book.pdf', sha256: 'abc' });
  assert.equal(BOOKS_URL, 'https://janelleglass.github.io/practice-books/');
  assert.deepEqual(calls.map((c) => c.url), [`${BOOKS_URL}books.json`, `${BOOKS_URL}my-scale-book.pdf?v=abc`]);
  for (const c of calls) {
    assert.equal(c.opts.cache, 'no-store');
    assert.equal(c.opts.redirect, 'error');
  }
  await assert.rejects(bookSite(async () => new Response('', { status: 404 })).list());
});

// ---- One device ----

test('a new book is added, once', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  assert.deepEqual((await a.update()).stored, ['my-scale-book']);
  assert.deepEqual(a.names(), [NAME]);
  assert.equal(a.byName(NAME).pageCount, 36);
  await a.update();
  assert.equal(a.files.size, 1);
  assert.equal(site.downloads, 1);
});

test('a score with that name becomes the book, keeping everything of its own', async () => {
  const { site, devices: [a] } = setup('A');
  const id = a.add('my scale book', pdf(30));
  const s = a.draw(id, 12);
  a.setMember('favorites', id, true);
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  assert.equal(a.files.size, 1);
  assert.equal(a.files.get(id).book, 'my-scale-book');
  assert.equal(a.files.get(id).name, 'my scale book');
  assert.equal(a.content(id), pdf(36));
  assert.deepEqual(a.marks(id, 12), [s]);
  assert.deepEqual(a.folderNames('favorites'), ['my scale book']);
});

test('the same PDF here under another name becomes the book too', async () => {
  const { site, devices: [a] } = setup('A');
  const id = a.add('scales final', pdf(36));
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  assert.deepEqual([...a.files.keys()], [id]);
  assert.equal(a.files.get(id).book, 'my-scale-book');
});

test('an update keeps the score’s id, name, markings, typed notes, Index, zoom, crop and folders', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const { id } = a.byName(NAME);
  a.rename(id, 'Scales');
  const s = a.draw(id, 19);
  a.addMarks(id, 2, [{ kind: 'section', title: 'G major', y: 0 }, { kind: 'note', x: 0.1, y: 0.1, w: 0.3, text: 'slow bow' }]);
  a.setZoom(id, 0.8);
  a.adjust(id, 3, 90);
  const folder = a.makeFolder('Practice');
  a.setMember(folder, id, true);
  site.put('my-scale-book', NAME, pdf(40), { updated: '2027-01-10' });
  assert.deepEqual((await a.update()).stored, ['my-scale-book']);
  assert.equal(a.files.size, 1);
  assert.equal(a.files.get(id).name, 'Scales');
  assert.equal(a.files.get(id).pageCount, 40);
  assert.deepEqual(a.marks(id, 19), [s]);
  assert.equal(a.marksOn(id, 2).length, 2);
  assert.equal(a.zoomOf(id), 0.8);
  assert.equal(a.view(id, 3).rot, 90);
  assert.deepEqual(a.folderNames(folder), ['Scales']);
  assert.equal((await a.books())[0].updated, '2027-01-10');
});

test('a PDF that doesn’t match its sha256, or isn’t one, changes nothing; the other books go on', () => quiet(async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const { id } = a.byName(NAME);
  site.put('my-scale-book', NAME, pdf(37), { sha256: 'b'.repeat(64) });
  site.put('my-sight-reading', 'My Sight Reading', pdf(5, 'line'));
  const r = await a.update();
  assert.deepEqual([r.failed, r.stored], [['my-scale-book'], ['my-sight-reading']]);
  assert.equal(a.content(id), pdf(36));
  site.put('my-scale-book', NAME, '<html>not found');
  assert.deepEqual((await a.update()).failed, ['my-scale-book']);
  assert.equal(a.content(id), pdf(36));
  site.put('my-scale-book', NAME, pdf(37));
  await a.update();
  assert.equal(a.content(id), pdf(37));
}));

test('offline, or with an unreadable list, nothing changes', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const before = JSON.stringify([...a.files]);
  site.put('my-scale-book', NAME, pdf(37));
  a.online = false;
  assert.ok((await a.update()).offline);
  assert.equal(site.lists, 1); // not even tried
  a.online = true;
  site.down = true;
  assert.ok((await a.update()).offline);
  site.down = false;
  site.list = async () => '<html>';
  assert.ok((await a.update()).offline);
  assert.equal(JSON.stringify([...a.files]), before);
});

test('the site is asked at most once every 15 minutes, unless asked for', async () => {
  const { site, clock, devices: [a] } = setup('A');
  await a.practice.check();
  clock.now += 14 * MIN;
  assert.ok((await a.practice.check()).skipped);
  assert.equal(site.lists, 1);
  clock.now += 2 * MIN;
  await Promise.all([a.practice.check(), a.practice.check()]); // started and came back at once
  assert.equal(site.lists, 2);
  await a.update();
  assert.equal(site.lists, 3);
});

test('a book that is open is updated when it closes', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const { id } = a.byName(NAME);
  a.open = id;
  site.put('my-scale-book', NAME, pdf(37));
  assert.deepEqual((await a.update()).waiting, ['my-scale-book']);
  assert.equal(a.content(id), pdf(36));
  assert.ok(a.practice.isWaiting('my-scale-book'));
  a.open = null;
  await a.practice.closed();
  assert.equal(a.content(id), pdf(37));
  assert.equal(await a.practice.closed(), null); // nothing waits now
});

test('a book opened while its new version downloads isn’t swapped under the reader', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const { id } = a.byName(NAME);
  site.put('my-scale-book', NAME, pdf(37));
  a.beforeStore = () => { a.open = id; };
  assert.deepEqual((await a.update()).waiting, ['my-scale-book']);
  assert.equal(a.content(id), pdf(36));
  a.beforeStore = null;
  a.open = null;
  await a.practice.closed();
  assert.equal(a.content(id), pdf(37));
});

test('a deleted book stays deleted, through updates and syncs, until it is added back', async () => {
  const { drive, site, devices: [a, b] } = setup('A', 'B');
  const old = a.add(NAME, pdf(30));
  await sync(drive, a);
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  await b.update();
  const s = a.draw(old, 4);
  await sync(drive, a);
  a.delete(old);
  site.put('my-scale-book', NAME, pdf(37));
  await a.update();
  await sync(drive, a);
  assert.equal(a.files.size, 0);
  // On this device only, and nothing in Drive is touched.
  assert.equal(pdfsIn(drive).filter((m) => !m.trashed).length, 1);
  await sync(drive, b);
  assert.deepEqual(b.names(), [NAME]);
  await a.practice.addBack('my-scale-book');
  assert.deepEqual(a.names(), [NAME]);
  await sync(drive, a);
  assert.deepEqual(a.marks(a.byName(NAME).id, 4), [s]); // its markings come back from Drive
});

test('a book taken off the site stays here, and is marked as no longer updated', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  site.entries.clear();
  await a.update();
  assert.deepEqual(a.names(), [NAME]);
  assert.equal((await a.books())[0].listed, false);
  site.put('my-scale-book', NAME, pdf(37));
  await a.update();
  assert.equal(a.byName(NAME).pageCount, 37);
  assert.equal((await a.books())[0].listed, true);
});

test('a damaged copy is fetched again from the site, without waiting 15 minutes', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.practice.check();
  const f = a.byName(NAME);
  f.damaged = true;
  a.blobs.set(f.id, bytes('broken'));
  await a.practice.check();
  assert.equal(a.content(f.id), pdf(36));
  assert.ok(!f.damaged);
});

// ---- Links ----

test('a cold link asks the site, and finds the book once it has come', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  assert.equal(await a.practice.mayHelp({ score: NAME, page: 19 }, await a.scores()), true);
  assert.equal(await a.practice.named(NAME), null);
  await a.update();
  const { score } = await a.practice.named('my scale book');
  assert.equal(score.pageCount, 36);
  assert.equal(await a.practice.mayHelp({ score: NAME, page: 19 }, await a.scores()), false);
  // Renamed here, the chart's links still find it.
  a.rename(score.id, 'Scales');
  assert.equal((await a.practice.named(NAME)).score.id, score.id);
});

test('a cold link to page 37 of a book whose copy here has 36 pages updates it first', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.practice.check();
  site.put('my-scale-book', NAME, pdf(37));
  const link = { score: NAME, page: 37 };
  assert.ok((await a.practice.check()).skipped); // checked a moment ago
  assert.equal(await a.practice.mayHelp(link, await a.scores()), true);
  await a.update();
  assert.equal((await a.practice.named(NAME)).score.pageCount, 37);
  assert.equal(await a.practice.mayHelp(link, await a.scores()), false);
});

test('links to other scores don’t ask the site once its books are known', async () => {
  const { site, devices: [a] } = setup('A');
  a.add('Warm-up Tunes', pdf(10));
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const files = await a.scores();
  assert.equal(await a.practice.mayHelp({ score: 'Warm-up Tunes', page: 99 }, files), false);
  assert.equal(await a.practice.mayHelp({ score: 'Warm-up' }, files, true), false);
  a.delete(a.byName(NAME).id);
  assert.equal(await a.practice.mayHelp({ score: NAME, page: 1 }, await a.scores()), false); // deleted on purpose
});

// ---- Google Drive ----

test('a book’s PDF never goes to Drive, and doesn’t count as waiting to', async () => {
  const { drive, site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  await sync(drive, a);
  assert.equal(pdfsIn(drive).length, 0);
  a.delete(a.byName(NAME).id);
  await sync(drive, a);
  assert.equal(a.kv.has('sync:tomb:x'), false);
  assert.equal([...a.kv.keys()].some((k) => k.startsWith('sync:tomb:')), false);
});

test('Drive holding an older PDF never puts it back, and its copy is left alone', async () => {
  const { drive, site, devices: [a] } = setup('A');
  const id = a.add(NAME, pdf(30));
  await sync(drive, a);
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const before = JSON.stringify(pdfsIn(drive));
  for (let i = 0; i < 3; i++) {
    const r = await sync(drive, a);
    assert.deepEqual([r.uploaded, r.downloaded, r.deleted, r.trashed, r.renamed, r.failed], [0, 0, 0, 0, 0, 0]);
    site.put('my-scale-book', NAME, pdf(37 + i));
    await a.update();
  }
  assert.equal(a.content(id), pdf(39));
  assert.equal(a.files.size, 1);
  assert.equal(JSON.stringify(pdfsIn(drive)), before);
  // Nor does putting Drive's copy in its trash take the book away.
  await drive.update(pdfsIn(drive)[0].id, { trashed: true });
  await sync(drive, a);
  assert.equal(a.content(id), pdf(39));
});

test('a device that got the book from the site doesn’t also download Drive’s old copy', async () => {
  const { drive, site, devices: [a, b] } = setup('A', 'B');
  const id = a.add(NAME, pdf(30));
  const s = a.draw(id, 7);
  a.add('Grace', 'g');
  await sync(drive, a);
  site.put('my-scale-book', NAME, pdf(36));
  await b.update(); // A hasn't taken it over yet
  await sync(drive, b);
  assert.deepEqual(b.names(), ['Grace', NAME]);
  assert.equal(b.byName(NAME).pageCount, 36);
  // Its markings, kept in Drive by the old PDF, come all the same.
  assert.deepEqual(b.marks(b.byName(NAME).id, 7), [s]);
  assert.equal(pdfsIn(drive).filter((m) => m.trashed).length, 0);
});

test('a device that got Drive’s old copy first takes that one over', async () => {
  const { drive, site, devices: [a, b] } = setup('A', 'B');
  a.add(NAME, pdf(30));
  await sync(drive, a);
  await sync(drive, b);
  site.put('my-scale-book', NAME, pdf(36));
  await b.update();
  await sync(drive, b);
  assert.deepEqual(b.names(), [NAME]);
  assert.equal(b.byName(NAME).pageCount, 36);
  // A, still on the old version of everything, keeps its own copy.
  await sync(drive, a);
  assert.equal(a.byName(NAME).pageCount, 30);
});

test('two identical old copies in Drive are both left there', async () => {
  const { drive, site, devices: [a, b] } = setup('A', 'B');
  a.add(NAME, pdf(30));
  b.add(NAME, pdf(30));
  const before = await drive.list();
  const realList = drive.list.bind(drive);
  drive.list = async () => before;
  await sync(drive, a);
  await sync(drive, b);
  drive.list = realList;
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  await b.update();
  await sync(drive, a);
  await sync(drive, b);
  assert.equal(pdfsIn(drive).filter((m) => !m.trashed).length, 2);
  assert.deepEqual([a.files.size, b.files.size], [1, 1]);
});

test('markings, Index, zoom and folders sync between devices on different versions of a book', async () => {
  const { drive, site, devices: [a, b] } = setup('A', 'B');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  await b.update();
  const ida = a.byName(NAME).id;
  const idb = b.byName(NAME).id;
  const s1 = b.draw(idb, 19);
  await sync(drive, b);
  site.put('my-scale-book', NAME, pdf(37));
  await a.update(); // only A
  const s2 = a.draw(ida, 37);
  a.addMarks(ida, 1, [{ kind: 'section', title: 'Week 1', y: 0 }]);
  a.setZoom(ida, 0.7);
  a.setMember('favorites', ida, true);
  await sync(drive, a);
  assert.deepEqual(a.marks(ida, 19), [s1]);
  b.erase(idb, 19, s1);
  await sync(drive, b);
  assert.deepEqual(b.marks(idb, 37), [s2]); // waits for its page
  assert.equal(b.marksOn(idb, 1)[0].title, 'Week 1');
  assert.equal(b.zoomOf(idb), 0.7);
  assert.deepEqual(b.folderNames('favorites'), [NAME]);
  await b.update();
  assert.deepEqual(b.marks(idb, 37), [s2]);
  await sync(drive, a);
  assert.deepEqual(a.marks(ida, 19), []);
  // Settled: an update alone isn't a change to send.
  await sync(drive, b);
  site.put('my-scale-book', NAME, pdf(38));
  await b.update();
  assert.equal(await dataPending(b), false);
});

test('markings made before a score became a book follow it, also from a device that hasn’t taken it over', async () => {
  const { drive, site, devices: [a, b] } = setup('A', 'B');
  const id = a.add(NAME, pdf(30));
  const s1 = a.draw(id, 5);
  a.setMember('favorites', id, true);
  await sync(drive, a);
  await sync(drive, b);
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const s2 = b.draw(id, 6); // under the old PDF
  await sync(drive, b);
  await sync(drive, a);
  assert.deepEqual(a.marks(id, 5), [s1]);
  assert.deepEqual(a.marks(id, 6), [s2]);
  const s3 = a.draw(id, 8);
  await sync(drive, a);
  await b.update();
  await sync(drive, b);
  assert.deepEqual(b.marks(id, 8), [s3]);
  assert.deepEqual(b.folderNames('favorites'), [NAME]);
});

test('sync refuses to overwrite or delete a book, even one that became a book part way through', async () => {
  const { site, devices: [a] } = setup('A');
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  const { id } = a.byName(NAME);
  assert.equal(await a.replaceContent(id, null, bytes(pdf(30)).buffer, 'x'), null);
  await a.deleteScore(id);
  assert.equal(a.content(id), pdf(36));
});

test('an ordinary score with an old copy’s name, added after deleting the book, syncs as usual', async () => {
  const { drive, site, devices: [a] } = setup('A');
  const old = a.add(NAME, pdf(30));
  await sync(drive, a);
  site.put('my-scale-book', NAME, pdf(36));
  await a.update();
  a.delete(old);
  a.add(NAME, pdf(3, 'mine'));
  for (let i = 0; i < 3; i++) {
    await sync(drive, a);
    await a.update();
  }
  assert.equal(a.byName(NAME).pageCount, 3);
  assert.equal(a.byName(NAME).book, undefined);
});

test('a backup with another version of a book doesn’t add a second copy', async () => {
  const here = [{ id: 'x', hash: 'h2', size: 2, book: 'my-scale-book' }];
  const plan = await planFiles([{ id: 'y', hash: 'h1', size: 1, book: 'my-scale-book' }], here, async () => null);
  assert.equal(plan[0].same, 'x');
});
