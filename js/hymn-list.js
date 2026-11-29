// The Hymn list: the open score's index typed out like a printed one, by
// title (A to Z, with a bar of letters to jump to) or by number (under its
// sections, with a bar to jump by the hundred), in columns on a wide screen.
// A search box narrows it. Tapping a hymn goes to it; Export saves the index
// as a spreadsheet (CSV: number, title, page). Made from the index itself
// (js/marks.js), so it needs nothing read or sent anywhere. The rules are in
// js/index-logic.js; js/index-ui.js opens it from the Index.
import { $, esc, toast } from './ui.js';
import { hymnList, hymnCsv, searchEntries } from './index-logic.js';
import { saveFile } from './backup.js';

const BLOCK = 30; // hymns in a block of columns (10 to a column, three across)

export function initHymnList({ entries, go, title = () => 'Index', onOpenChange = () => {} }) {
  const dlg = $('#hymn-list');
  const body = $('#hl-body');
  const jump = $('#hl-jump');
  const search = $('#hl-search');
  let by = 'title';
  let key = null; // the score the list was last open for (its place is kept)

  function open(scoreKey) {
    if (scoreKey !== key) {
      key = scoreKey;
      search.value = '';
      body.scrollTop = 0;
    }
    render();
    dlg.showModal();
    onOpenChange(true);
  }

  function close() {
    if (dlg.open) dlg.close();
  }
  dlg.addEventListener('close', () => onOpenChange(false));
  $('#hl-done').addEventListener('click', close);

  function row(e) {
    const t = e.title ? esc(e.title) : '<i>No title</i>';
    return by === 'title'
      ? `<button type="button" class="hl-row" data-id="${esc(e.id)}"><span class="hl-t">${t}</span><span class="hl-dots"></span><span class="hl-n">${esc(e.n)}</span></button>`
      : `<button type="button" class="hl-row by-number" data-id="${esc(e.id)}"><span class="hl-n">${esc(e.n)}</span><span class="hl-t">${t}</span></button>`;
  }

  function render() {
    const all = entries();
    const hymns = all.filter((e) => e.kind === 'hymn');
    $('#hl-count').textContent = hymns.length ? String(hymns.length) : '';
    for (const b of dlg.querySelectorAll('[data-by]')) b.setAttribute('aria-checked', String(b.dataset.by === by));
    if (!hymns.length) {
      body.innerHTML = '<p class="hl-note">No hymns in the index yet. Add them from the Index with <b>Add many</b> or <b>Find hymn pages</b>, then give them titles with <b>Paste titles</b>.</p>';
      jump.replaceChildren();
      return;
    }
    const q = search.value.trim();
    const groups = q ? [{ head: '', items: searchEntries(all, q).filter((e) => e.kind === 'hymn') }] : hymnList(all, by);
    // Each group in short blocks of columns, read down and across, one under
    // the next: a long list scrolls down and never back up to its next column.
    const blocks = (items) => {
      let out = '';
      for (let k = 0; k < items.length; k += BLOCK) out += `<div class="hl-cols">${items.slice(k, k + BLOCK).map(row).join('')}</div>`;
      return out;
    };
    let html = groups.map((g, i) => `<section class="hl-group">${g.head ? `<h3 class="hl-head" data-g="${i}">${esc(g.head)}</h3>` : ''}${blocks(g.items)}</section>`).join('');
    if (q && !groups[0].items.length) html = `<p class="hl-note">No hymn matches “${esc(q)}”.</p>`;
    const untitled = hymns.filter((e) => !e.title).length;
    if (!q && by === 'title' && untitled) {
      html += `<p class="hl-note">${untitled} hymn${untitled === 1 ? ' has' : 's have'} no title yet, so ${untitled === 1 ? 'it’s' : 'they’re'} only in the list by number. Paste titles in the Index gives them their titles.</p>`;
    }
    body.innerHTML = html;
    // The bar to jump: letters by title; by number, the hundreds.
    if (q) {
      jump.replaceChildren();
    } else if (by === 'title') {
      jump.innerHTML = groups.map((g, i) => `<button type="button" data-g="${i}">${esc(g.head)}</button>`).join('');
    } else {
      const ordered = groups.flatMap((g) => g.items);
      const marks = [];
      for (const e of ordered) {
        const v = parseInt(e.n, 10);
        if (!(v > 0)) continue;
        const h = v < 100 ? 1 : Math.floor(v / 100) * 100;
        if (!marks.some((m) => m.h === h)) marks.push({ h, id: e.id });
      }
      jump.innerHTML = marks.length > 1 ? marks.map((m) => `<button type="button" data-row="${esc(m.id)}">${m.h}</button>`).join('') : '';
    }
  }

  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('.hl-row');
    if (!b) return;
    const e = entries().find((x) => x.id === b.dataset.id);
    if (!e) return;
    close();
    go(e);
  });

  jump.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const to = b.dataset.g != null
      ? body.querySelector(`.hl-head[data-g="${b.dataset.g}"]`)
      : body.querySelector(`.hl-row[data-id="${CSS.escape(b.dataset.row)}"]`);
    if (to) to.scrollIntoView({ block: 'start', inline: 'start' });
  });

  for (const b of dlg.querySelectorAll('[data-by]')) {
    b.addEventListener('click', () => {
      if (by === b.dataset.by) return;
      by = b.dataset.by;
      body.scrollTop = 0;
      render();
    });
  }
  search.addEventListener('input', render);
  search.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    const first = body.querySelector('.hl-row');
    if (first) first.click();
  });

  // The index as a spreadsheet: to keep, print, or open in Numbers or Excel.
  $('#hl-export').addEventListener('click', async () => {
    const name = `${title().replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Hymns'} index.csv`;
    const how = await saveFile(new Blob([hymnCsv(entries())], { type: 'text/csv' }), name);
    if (how === 'downloaded') toast(`Saved “${name}”.`, 2600);
  });

  return {
    open,
    close,
    get isOpen() { return dlg.open; },
  };
}
