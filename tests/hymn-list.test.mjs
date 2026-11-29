// Run with: node --test tests/hymn-list.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hymnList, hymnCsv, titleLetter } from '../js/index-logic.js';

const hymn = (n, title, index) => ({ id: `h${n}`, kind: 'hymn', n, title, index, num: index + 3, y: 0 });
const section = (title, index) => ({ id: `s${title}`, kind: 'section', title, index, num: index + 3, y: 0 });
const book = [
  section('Advent', 0), hymn('1', 'O Come, O Come, Emmanuel', 0), hymn('2', 'Comfort, Comfort Now', 1),
  section('Christmas', 2), hymn('3', 'Silent Night', 2), hymn('10', 'Angels We Have Heard on High', 3), hymn('10a', 'angels from the realms', 4),
  hymn('11', '', 5), hymn('12', '’Tis the Season', 6), hymn('13', '10,000 Reasons', 7), hymn('14', 'Ángel Song', 8),
];
const show = (groups) => groups.map((g) => `${g.head}: ${g.items.map((e) => e.n).join(' ')}`);

test('by title: A to Z under first letters, ignoring case, accents and marks; untitled hymns left out', () => {
  assert.deepEqual(show(hymnList(book, 'title')), [
    '#: 13',
    'A: 14 10a 10', // Angel before Angels
    'C: 2',
    'O: 1',
    'S: 3',
    'T: 12',
  ]);
  // Numbers in titles in number order.
  const v = [hymn('20', 'Psalm 10', 1), hymn('21', 'Psalm 2', 2), hymn('22', 'Psalm 1', 3)];
  assert.deepEqual(show(hymnList(v, 'title')), ['P: 22 21 20']);
  assert.equal(titleLetter('Éternel'), 'E');
  assert.equal(titleLetter('“Hark!'), 'H');
});

test('by number: number order under the sections', () => {
  assert.deepEqual(show(hymnList(book, 'number')), ['Advent: 1 2', 'Christmas: 3 10 10a 11 12 13 14']);
  const plain = [hymn('5', 'E', 2), hymn('4', 'D', 1)];
  assert.deepEqual(show(hymnList(plain, 'number')), [': 4 5']);
  assert.deepEqual(hymnList([], 'title'), []);
});

test('the index as a spreadsheet', () => {
  const csv = hymnCsv([hymn('2', 'Be still, my soul', 1), hymn('1', 'Say "Amen"', 0), section('Lent', 2)]);
  assert.equal(csv, 'Number,Title,Page\r\n1,"Say ""Amen""",3\r\n2,"Be still, my soul",4\r\n');
});
