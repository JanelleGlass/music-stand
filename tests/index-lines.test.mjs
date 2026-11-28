// Run with: node --test tests/index-lines.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexEntries } from '../js/index-lines.js';

// A line of words as read: [text, x0, width] at y (30 px high).
const line = (id, y, ...ws) => ws.map(([text, x0, w]) => ({ text, x0, y0: y, x1: x0 + w, y1: y + 30, line: id }));
const labels = (es) => es.map((e) => e.label);
const found = (words, more) => indexEntries(words, more).entries;

test('each line ending in a number is an entry, with the box round it', () => {
  const words = [
    ...line('1.1.1', 100, ['INDEX', 400, 120], ['OF', 530, 40], ['TITLES', 580, 130]),
    ...line('2.1.1', 200, ['A', 100, 20], ['child', 130, 80], ['of', 220, 30], ['the', 260, 50], ['King', 320, 70], ['......................', 400, 220], ['468', 640, 60]),
    ...line('2.1.2', 240, ['Abide', 100, 90], ['with', 200, 60], ['me,', 270, 50], ['fast', 330, 60], ['falls', 400, 70], ['the.........', 480, 150], ['50', 660, 40]),
  ];
  const es = found(words);
  assert.deepEqual(labels(es), ['468 A child of the King', '50 Abide with me, fast falls the']);
  assert.deepEqual(es[0].box, { x0: 100, y0: 200, x1: 700, y1: 230 });
  assert.equal(es[1].n, '50');
});

test('two columns read as one line give two entries', () => {
  const words = line('3.1.1', 300,
    ['Amazing', 100, 120], ['grace', 230, 80], ['..........', 320, 200], ['108', 530, 60],
    ['Christ', 800, 90], ['is', 900, 25], ['alive!', 935, 80], ['...........', 1025, 220], ['182', 1255, 60]);
  const es = found(words);
  assert.deepEqual(labels(es), ['108 Amazing grace', '182 Christ is alive!']);
  assert.deepEqual([es[0].box.x1, es[1].box.x0], [590, 800]);
});

test('a number inside a title doesn’t end it; a number with no title isn’t an entry', () => {
  const words = [
    ...line('4.1.1', 400, ['Psalm', 100, 90], ['23', 200, 35], ['..........', 245, 200], ['456', 455, 60]),
    ...line('4.1.2', 440, ['589', 860, 50]), // a page number
  ];
  assert.deepEqual(labels(found(words)), ['456 Psalm 23']);
});

test('a title going on to the next line is one entry over both lines', () => {
  const words = [
    ...line('5.1.0', 460, ['Christ', 100, 90], ['is', 200, 30], ['alive', 240, 70], ['......', 320, 300], ['182', 640, 60]),
    ...line('5.1.1', 500, ['Christ,', 100, 90], ['whose', 200, 80], ['glory', 290, 70], ['fills', 370, 60], ['all', 440, 50], ['the', 500, 50], ['world', 560, 80]),
    ...line('5.1.2', 532, ['the', 130, 45], ['skies', 185, 70], ['..', 265, 30], ['233', 640, 60]),
    // The heading of a new letter, well apart, doesn't run on into the next entry.
    ...line('5.1.3', 620, ['C', 380, 30]),
    ...line('5.1.4', 680, ['Can', 100, 50], ['you', 160, 50], ['count', 220, 80], ['.......', 310, 300], ['98', 650, 40]),
  ];
  const es = found(words);
  assert.deepEqual(labels(es), ['182 Christ is alive', '233 Christ, whose glory fills all the world the skies', '98 Can you count']);
  assert.deepEqual(es[1].box, { x0: 100, y0: 500, x1: 700, y1: 562 });
  assert.equal(es[2].box.y0, 680);
});

test('a line whose number wasn’t read doesn’t run on into the next', () => {
  const words = [
    ...line('6.1.1', 100, ['Amazing', 100, 120], ['grace', 230, 80], ['..........', 320, 260], ['108', 640, 60]),
    // Its number not read, and it's short: not a title going on.
    ...line('6.1.2', 132, ['As', 100, 40], ['we', 150, 40], ['come', 200, 70], ['to', 280, 30], ['You', 320, 50]),
    ...line('6.1.3', 164, ['As', 120, 40], ['with', 170, 60], ['gladness', 240, 110], ['........', 360, 260], ['123', 640, 60]),
    // Leaders, no number.
    ...line('6.1.4', 196, ['Almighty', 100, 120], ['Father', 230, 90], ['..........', 330, 280]),
    ...line('6.1.5', 228, ['Am', 100, 40], ['I', 150, 10], ['a', 170, 15], ['soldier', 195, 100], ['.......', 300, 320], ['609', 640, 60]),
  ];
  const { entries, missing } = indexEntries(words);
  assert.deepEqual(labels(entries), ['108 Amazing grace', '123 As with gladness', '609 Am I a soldier']);
  assert.equal(missing, 2);
  assert.deepEqual([entries[2].box.y0, entries[2].box.y1], [228, 258]);
});

test('numbers read apart from their titles, or only on a second reading, join them', () => {
  // The titles in one block, their numbers in another, read after them.
  const words = [
    ...line('7.1.1', 100, ['As', 100, 40], ['we', 150, 40], ['come', 200, 70], ['.......', 280, 300]),
    ...line('7.1.2', 132, ['As', 100, 40], ['with', 150, 60], ['gladness', 220, 110], ['.....', 340, 240]),
    ...line('8.1.1', 102, ['671', 640, 60]),
  ];
  const first = indexEntries(words);
  assert.deepEqual(labels(first.entries), ['671 As we come']);
  assert.equal(first.missing, 1);
  // A second reading has the other number.
  const more = line('1.1.1', 133, ['As', 100, 40], ['wiih', 150, 60], ['123', 642, 58]);
  const both = indexEntries(words, more);
  assert.deepEqual(labels(both.entries), ['671 As we come', '123 As with gladness']);
  assert.equal(both.missing, 0);
  assert.equal(both.entries[1].box.x1, 700);
});

test('labels leave out what text recognition made of the dots', () => {
  const words = line('9.1.1', 100, ['*', 80, 10], ['Abide', 100, 80], ['with', 190, 60], ['me', 260, 40], ['..................', 310, 200], ['veer', 520, 60], ['50', 650, 40]);
  assert.deepEqual(labels(found(words)), ['50 Abide with me']);
});

test('look-alike letters in a number still count', () => {
  const words = line('6.1.1', 700, ['Alas!', 100, 70], ['and', 180, 50], ['did', 240, 40], ['my', 290, 40], ['Savior', 340, 90], ['bleed?', 440, 90], ['....', 540, 60], ['l63', 610, 55]);
  assert.deepEqual(labels(found(words)), ['163 Alas! and did my Savior bleed?']);
});

test('with columns to go by, each box is the width of its column', () => {
  const rows = [['A child of the King', '468'], ['A hymn of glory', '228'], ['Abide with me', '50'], ['Amazing grace', '108']];
  const words = rows.flatMap(([t, n], i) => {
    const y = 100 + i * 32;
    const ws = t.split(' ').map((w, j) => [w, 100 + j * 70, 60]);
    // The first title's first words are read on a row of their own, a little high.
    if (i === 0) return [...line(`a.${i}`, y - 12, ...ws.slice(0, 2)), ...line(`b.${i}`, y, ...ws.slice(2), ['......', 450, 150], [n, 640, 60])];
    return line(`c.${i}`, y, ...ws, ['......', 450, 150], [n, 640, 60]);
  });
  const es = found(words);
  assert.deepEqual(es.map((e) => [e.n, e.box.x0, e.box.x1]), [['468', 100, 700], ['228', 100, 700], ['50', 100, 700], ['108', 100, 700]]);
});
