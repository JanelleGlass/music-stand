// Run with: node --test tests/pinch.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SCALE, NONE, clampView, pinchTo, panBy, settle, shownPart, overlap, twoFingers } from '../js/pinch.js';

const W = 800;
const H = 1000;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test('the magnified music always covers the screen', () => {
  assert.deepEqual(clampView({ s: 2, x: 50, y: 50 }, W, H), { s: 2, x: 0, y: 0 });
  assert.deepEqual(clampView({ s: 2, x: -2000, y: -5000 }, W, H), { s: 2, x: -800, y: -1000 });
  assert.deepEqual(clampView({ s: 0.5, x: -10, y: 10 }, W, H), { s: 1, x: 0, y: 0 });
  assert.equal(clampView({ s: 9, x: 0, y: 0 }, W, H).s, MAX_SCALE);
});

test('pinching keeps the music under the fingers', () => {
  // Spreading from 100 to 200 px apart around (400, 300): twice as big, (400, 300) stays put.
  const v = pinchTo(NONE, { x: 400, y: 300 }, 100, { x: 400, y: 300 }, 200, W, H);
  assert.deepEqual(v, { s: 2, x: -400, y: -300 });
  // The music point that was at (400, 300) shows there: 2 × 400 − 400 = 400.
  near(v.s * 400 + v.x, 400);
  // Then moving both fingers 100 px left with the same spread moves the music with them.
  const w = pinchTo(v, { x: 400, y: 300 }, 200, { x: 300, y: 300 }, 200, W, H);
  assert.deepEqual(w, { s: 2, x: -500, y: -300 });
  // Pinching back in past normal stops at normal.
  assert.deepEqual(pinchTo(v, { x: 400, y: 300 }, 200, { x: 400, y: 300 }, 50, W, H), { s: 1, x: 0, y: 0 });
});

test('a finger moves the magnified music, not past its edges', () => {
  const v = { s: 2, x: -400, y: -300 };
  assert.deepEqual(panBy(v, 100, -50, W, H), { s: 2, x: -300, y: -350 });
  assert.deepEqual(panBy(v, 1000, 1000, W, H), { s: 2, x: 0, y: 0 });
  assert.deepEqual(panBy(NONE, 30, 30, W, H), { s: 1, x: 0, y: 0 });
});

test('let go barely magnified, it goes back to normal', () => {
  assert.deepEqual(settle({ s: 1.05, x: -10, y: -20 }), { s: 1, x: 0, y: 0 });
  assert.deepEqual(settle({ s: 1.5, x: -10, y: -20 }), { s: 1.5, x: -10, y: -20 });
});

test('the part of the screen that shows, and overlaps', () => {
  assert.deepEqual(shownPart({ s: 2, x: -400, y: -300 }, W, H), { x: 200, y: 150, w: 400, h: 500 });
  assert.deepEqual(shownPart(NONE, W, H), { x: 0, y: 0, w: 800, h: 1000 });
  assert.deepEqual(overlap({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 80, w: 100, h: 100 }), { x: 50, y: 80, w: 50, h: 20 });
  assert.equal(overlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 5, h: 5 }), null);
  assert.deepEqual(twoFingers({ x: 0, y: 0 }, { x: 30, y: 40 }), { m: { x: 15, y: 20 }, d: 50 });
});
