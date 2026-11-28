// Tap areas for every line of a printed index (js/index-ui.js): the entries
// on a page, found in the words text recognition read on it (js/ocr.js), each
// with its box. No DOM, unit tested (tests/index-lines.test.mjs).
//
// An entry is a title and the hymn number after it, with dot leaders or a
// gap between ("A child of the King ...... 468"). The numbers line up where
// each of the book's columns ends, which is how the columns are found. Words
// go into rows by where they are on the page (text recognition can read a
// column of numbers apart from its titles, or the dots as stray letters);
// each row of each column is one entry: its title and the number at the
// column's end ("Psalm 23 ...... 456" is 456).
//
// A title too long for its line goes on to the next, indented, where its
// number is: both lines are the entry. A title left without a number (it
// wasn't read) takes one from a second reading of the page, `more`, on its
// row; failing that, it has no tap area and is counted as missing.
import { numberOf } from './hymn-find.js';
import { parseTitleList } from './index-logic.js';

const ROW = 0.5; // words whose middles are this close (times the words' height) are on one row
const TALL = 2.5; // taller than this (times the height) isn't a word of a line
const EDGE = 3; // a number this close to where its column's numbers end is the entry's
const WRAP_GAP = 0.6; // a title's second line: no more space than this above it
const INDENT = 0.8; // and it starts at least this much further in
const FULL = 6; // its first line reaching to within this of the column's end
const TITLE_GAP = 1.2; // a title's words are no further apart than this
const MIN_TITLE = 4; // letters, for a title (less is a bit of the dots)

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const letters = (t) => (t.match(/\p{L}/gu) || []).length;
const titleLetters = (ws) => ws.reduce((n, w) => n + letters(w.text.split(LEADERS)[0]), 0);
const LEADERS = /[.·…_]{3,}/;
const leaders = (t) => LEADERS.test(t);
const mid = (w) => (w.y0 + w.y1) / 2;
const boxOf = (ws) => ({
  x0: Math.min(...ws.map((w) => w.x0)),
  y0: Math.min(...ws.map((w) => w.y0)),
  x1: Math.max(...ws.map((w) => w.x1)),
  y1: Math.max(...ws.map((w) => w.y1)),
});

// words, more: [{ text, x0, y0, x1, y1 }] (px). Returns { entries, missing }:
// entries [{ n, label, box: { x0, y0, x1, y1 } }] (n the hymn number, label
// the entry as one line, "468 A child of the King"), and how many titles
// were left without a number.
export function indexEntries(words, more = []) {
  const ws = words.filter((w) => w.text && w.y1 > w.y0);
  const h = median(ws.filter((w) => letters(w.text) >= 2).map((w) => w.y1 - w.y0)) || median(ws.map((w) => w.y1 - w.y0)) || 1;
  const rows = makeRows(ws.filter((w) => w.y1 - w.y0 <= TALL * h), h);
  const ends = columnEnds(rows, h);
  // Which column a word is in: past one column's numbers is the next one's.
  const columnOf = (w) => ends.filter((e) => w.x0 > e + h).length;

  // Each row of each column: an entry, or a title still without a number.
  const segs = [];
  rows.forEach((row, r) => {
    const byColumn = new Map();
    for (const w of row) {
      const k = columnOf(w);
      if (ends.length && k >= ends.length) continue; // past the last column
      if (!byColumn.has(k)) byColumn.set(k, []);
      byColumn.get(k).push(w);
    }
    for (const [k, cws] of byColumn) {
      const found = ends.length ? [entryIn(cws, ends[k], h)] : splitAtNumbers(cws, h);
      for (const s of found) if (s.n || titleLetters(s.words) >= MIN_TITLE) segs.push({ ...s, r, k: ends.length ? k : Math.round(s.words[0].x0 / (20 * h)) });
    }
  });

  // Titles going on to the next line.
  for (const s of segs) {
    if (s.n || s.words.some((w) => leaders(w.text))) continue;
    const a = boxOf(s.words);
    if (ends.length && a.x1 < ends[s.k] - FULL * h) continue;
    const t = segs.find((u) => {
      if (u.r !== s.r + 1 || u.k !== s.k || !u.n) return false;
      const b = boxOf(u.words);
      return b.x0 >= a.x0 + INDENT * h && b.x0 <= a.x0 + 6 * h && b.y0 - a.y1 <= WRAP_GAP * h;
    });
    if (t) {
      t.words = [...s.words, ...t.words];
      s.gone = true;
    }
  }

  // Titles left without a number: one from the second reading, on their row,
  // where the column's numbers end.
  for (const s of segs) {
    if (s.n || s.gone) continue;
    const cy = median(s.words.filter((w) => letters(w.text) >= 2).map(mid));
    const end = Math.max(...s.words.filter((w) => letters(w.text) >= 2).map((w) => w.x1));
    const edge = ends.length ? ends[s.k] : null;
    const found = more
      .filter((m) => numberOf(m.text) && Math.abs(mid(m) - cy) <= ROW * h && m.x0 >= end - h / 2 && (edge == null || Math.abs(m.x1 - edge) <= EDGE * h))
      .sort((p, q) => p.x0 - q.x0)[0];
    if (found) {
      s.n = numberOf(found.text);
      s.words = [...s.words, found];
    }
  }

  // One entry a line: where a line was read as two rows (its dots sit low),
  // the two are one, with the better title.
  const kept = [];
  for (const s of segs.filter((x) => x.n && !x.gone)) {
    const b = boxOf(s.words);
    const twin = kept.find((o) => o.k === s.k && overlapY(boxOf(o.words), b) > 0.5);
    if (!twin) kept.push(s);
    else if (titleLetters(s.words) > titleLetters(twin.words)) Object.assign(twin, { n: s.n, words: [...s.words, ...twin.words.filter((w) => !s.words.includes(w))], better: s.words });
    else twin.words = [...twin.words, ...s.words.filter((w) => !twin.words.includes(w))];
  }
  const missing = segs.filter((s) => !s.n && !s.gone && !kept.some((o) => o.k === s.k && overlapY(boxOf(o.words), boxOf(s.words)) > 0.5)).length;
  // Each box the width of its column, so all of the line taps (a word or
  // two read on a row of their own leave it short otherwise).
  const starts = new Map();
  for (const s of kept) {
    if (!starts.has(s.k)) starts.set(s.k, median(kept.filter((o) => o.k === s.k).map((o) => boxOf(o.words).x0)));
  }
  const entries = kept.map((s) => {
    const box = boxOf(s.words);
    if (ends.length) Object.assign(box, { x0: Math.min(box.x0, starts.get(s.k)), x1: Math.max(box.x1, ends[s.k]) });
    return { n: s.n, label: label(s.better || s.words, s.n, h), box };
  });
  return { entries, missing };
}

// How much two boxes overlap up and down, as a share of the shorter.
function overlapY(a, b) {
  const o = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return o / Math.max(1, Math.min(a.y1 - a.y0, b.y1 - b.y0));
}

// Words in rows, top to bottom, each row left to right. A row follows its
// words along a slightly slanted scan.
function makeRows(ws, h) {
  const rows = [];
  for (const w of [...ws].sort((a, b) => a.x0 - b.x0)) {
    const cy = mid(w);
    let best = null;
    for (const r of rows) {
      const d = Math.abs(r.cy - cy);
      if (d <= ROW * h && r.x1 <= w.x0 + h / 2 && (!best || d < best.d)) best = { r, d };
    }
    if (best) {
      best.r.words.push(w);
      best.r.x1 = w.x1;
      if (w.y1 - w.y0 >= 0.6 * h) best.r.cy = cy; // not by dots, which sit low
    } else {
      rows.push({ words: [w], cy, x1: w.x1, top: cy });
    }
  }
  return rows.sort((a, b) => a.top - b.top).map((r) => r.words);
}

// Where the book's columns end: the right ends of the numbers after titles
// line up there. [] when that doesn't show (one column, as rows find it).
function columnEnds(rows, h) {
  const xs = [];
  for (const row of rows) {
    row.forEach((w, i) => {
      if (numberOf(w.text) && row.slice(0, i).some((x) => letters(x.text) >= 2)) xs.push(w.x1);
    });
  }
  xs.sort((a, b) => a - b);
  const groups = [];
  for (const x of xs) {
    const g = groups[groups.length - 1];
    if (g && x - g[g.length - 1] <= EDGE * h) g.push(x);
    else groups.push([x]);
  }
  return groups.filter((g) => g.length >= 3).map((g) => median(g));
}

// With no columns to go by: a row's entries, each ending at a number with
// dots before it, or a wide gap or the end of the row after it.
function splitAtNumbers(row, h) {
  const out = [];
  let cur = [];
  row.forEach((w, i) => {
    cur.push(w);
    const n = numberOf(w.text);
    if (!n || !cur.some((x) => letters(x.text) >= 2)) return;
    const prev = row[i - 1];
    const next = row[i + 1];
    if (!next || leaders(w.text) || (prev && leaders(prev.text)) || next.x0 - w.x1 > 2 * h) {
      out.push({ words: cur, n });
      cur = [];
    }
  });
  if (cur.length) out.push({ words: cur, n: null });
  return out;
}

// A row's words in one column: the title and the number at the column's end
// (edge; with none known, the last number after a title).
function entryIn(ws, edge, h) {
  for (let j = ws.length - 1; j >= 0; j--) {
    const n = numberOf(ws[j].text);
    if (n && (edge == null || Math.abs(ws[j].x1 - edge) <= EDGE * h) && ws.slice(0, j).some((x) => letters(x.text) >= 2)) {
      return { words: ws.slice(0, j + 1), n };
    }
  }
  return { words: ws, n: null };
}

// The entry as one line: its number, then its title, up to the dots (or a
// wide gap, where text recognition made letters of them).
function label(ws, n, h) {
  const title = [];
  const num = [...ws].reverse().find((w) => numberOf(w.text) === n);
  const words = ws.filter((w) => w !== num);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (title.length && w.x0 - words[i - 1].x1 > TITLE_GAP * h) break;
    const [before] = w.text.split(LEADERS);
    if (before && /\p{L}|\d/u.test(before)) title.push(before);
    if (leaders(w.text)) break;
  }
  while (title.length && !/\p{L}/u.test(title[0])) title.shift(); // a speck before it
  const text = title.join(' ').replace(/[\s.·…_—–-]+$/u, '').trim();
  const [parsed] = parseTitleList(`${text} ${n}`);
  const clean = parsed && parsed.n === n ? parsed.title : text;
  return clean ? `${n} ${clean}` : n;
}
