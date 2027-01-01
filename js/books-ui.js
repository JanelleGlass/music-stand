// Practice books in Settings: each book, when it was last updated, Check now,
// and Add back for one deleted on this device.
import { $, esc, toast } from './ui.js';
import { bookRecords } from './books-local.js';
import { listFiles, onLibraryChange } from './data.js';

// "2027-01-03", a day as written, or a time in ms.
function day(when) {
  const d = typeof when === 'string' ? new Date(`${when}T12:00:00`) : new Date(when);
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
}

export function initBooksUi(books) {
  const box = $('#books-list');
  const status = $('#books-status');
  const button = $('#books-check');
  let drawn = 0;

  function describe(r, file) {
    if (!file) return r.deleted ? 'Deleted on this device.' : 'Not here yet. It’s added at the next check.';
    const when = r.updated || r.storedAt;
    const parts = [`${file.pageCount} ${file.pageCount === 1 ? 'page' : 'pages'}`];
    if (when) parts.push(`updated ${day(when)}`);
    let out = `${parts.join(', ')}.`;
    if (books.isWaiting(r.id)) out += ' A new version comes in when you close it.';
    else if (r.listed === false) out += ' No longer updated.';
    return out;
  }

  async function render() {
    const turn = ++drawn;
    const files = await listFiles();
    const [records, state] = await Promise.all([bookRecords(files), books.state()]);
    if (turn !== drawn) return;
    records.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    box.innerHTML = records.map((r) => {
      const file = files.find((f) => f.book === r.id);
      const called = file && file.name !== r.name ? ` (here: ${file.name})` : '';
      return `<div class="row book-row"><span>${esc(r.name + called)}<small>${esc(describe(r, file))}</small></span>${!file && r.deleted ? `<button type="button" class="btn small" data-back="${esc(r.id)}">Add back</button>` : ''}</div>`;
    }).join('');
    button.disabled = books.checking;
    if (books.checking) status.textContent = 'Checking…';
    else if (state.readAt) status.textContent = `${records.length ? '' : 'No practice books yet. '}Last checked ${new Date(state.readAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`;
    else status.textContent = 'Not checked yet.';
  }

  // What a check the person asked for came to.
  function tell(r) {
    if (!r || r.offline) toast('Couldn’t reach the practice books. Check the internet connection.', 4000);
    else if (r.failed.length) toast('A practice book couldn’t be updated. The one here stays as it is.', 5000);
    else if (r.waiting.length) toast('A new version comes in when you close the score.', 4000);
    else toast(r.stored.length ? 'Practice books updated.' : 'Practice books are up to date.', 2500);
  }

  button.addEventListener('click', async () => tell(await books.check({ force: true })));
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-back]');
    if (!b) return;
    b.disabled = true;
    tell(await books.addBack(b.dataset.back));
  });
  const redraw = () => render().catch((e) => console.warn(e));
  books.onChange(redraw);
  onLibraryChange(redraw);
  redraw();
}
